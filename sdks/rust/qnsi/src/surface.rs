//! Manifest-driven operations. Catalog entries are not verified live availability.
use crate::service_client::ServiceClient;
use crate::{ApiError, Client, Error};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
    pub id: String,
    pub service: String,
    pub method: String,
    pub manifest_path: String,
    pub path: String,
    pub path_parameters: Vec<String>,
    pub description: String,
}

fn invalid(message: impl Into<String>) -> Error {
    ApiError {
        status_code: 0,
        code: Some("LOCAL_OPERATION_CONTRACT".into()),
        message: message.into(),
        body: None,
    }
    .into()
}

const CATALOG: &str = include_str!("surface-operations.json");

pub fn operations() -> Result<Vec<Operation>, Error> {
    parse_operations(CATALOG)
}

fn parse_operations(catalog: &str) -> Result<Vec<Operation>, Error> {
    serde_json::from_str(catalog)
        .map_err(|error| invalid(format!("Invalid bundled operation catalog: {error}")))
}

/// Resolve an operation ID and its path parameters to a method and an encoded
/// path. Takes the catalog text so a malformed catalog is a tested failure.
fn resolve(
    catalog: &str,
    operation_id: &str,
    parameters: &BTreeMap<String, String>,
) -> Result<(reqwest::Method, String), Error> {
    let mut operation = parse_operations(catalog)?
        .into_iter()
        .find(|item| item.id == operation_id)
        .ok_or_else(|| invalid("Unknown operation ID"))?;
    if parameters.len() != operation.path_parameters.len() {
        return Err(invalid(format!(
            "Required path parameters: {:?}",
            operation.path_parameters
        )));
    }
    let mut path = operation.path;
    operation
        .path_parameters
        .sort_by_key(|name| std::cmp::Reverse(name.len()));
    for name in operation.path_parameters {
        let value = parameters
            .get(&name)
            .filter(|value| !value.is_empty() && *value != "." && *value != "..")
            .ok_or_else(|| invalid(format!("Invalid or missing path parameter {name}")))?;
        path = path.replace(&format!(":{name}"), &encode_segment(value));
    }
    let method = operation
        .method
        .parse::<reqwest::Method>()
        .map_err(|error| invalid(error.to_string()))?;
    Ok((method, path))
}

pub(crate) fn encode_segment(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

impl Client {
    /// Execute a catalog operation with shared activation, tenant binding and retry.
    /// Backend schemas, policy and entitlement checks remain authoritative.
    pub async fn call_operation(
        &self,
        operation_id: &str,
        parameters: &BTreeMap<String, String>,
        body: Option<&Value>,
        query: Option<&[(&str, String)]>,
        idempotency_key: Option<&str>,
    ) -> Result<Value, Error> {
        let (method, path) = resolve(CATALOG, operation_id, parameters)?;
        ServiceClient::new(self.activation.clone(), self.http.clone(), "")
            .request(method, &path, body, query, idempotency_key)
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO_PARAMETERS: &str = r#"[{"id":"svc.op","service":"svc","method":"PATCH","manifestPath":"/x/{idx}/y/{id}","path":"/x/:idx/y/:id","pathParameters":["id","idx"],"description":"two parameters"}]"#;

    fn parameters(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect()
    }

    fn rejection(catalog: &str, id: &str, pairs: &[(&str, &str)]) -> String {
        resolve(catalog, id, &parameters(pairs))
            .unwrap_err()
            .to_string()
    }

    #[test]
    fn bundled_catalog_parses_and_resolves_longest_parameter_first() {
        assert!(operations().unwrap().len() > 800);
        let (method, path) = resolve(
            TWO_PARAMETERS,
            "svc.op",
            &parameters(&[("id", "a/b"), ("idx", "c d")]),
        )
        .unwrap();
        assert_eq!(method, reqwest::Method::PATCH);
        // `:idx` is substituted before `:id`; the other order would rewrite
        // the `:id` prefix of `:idx` and produce `/x/a%2Fbx/...`.
        assert_eq!(path, "/x/c%20d/y/a%2Fb");
    }

    #[test]
    fn malformed_catalog_and_method_are_local_contract_errors() {
        assert!(rejection("not json", "svc.op", &[]).starts_with(
            "qnsi: api error 0 LOCAL_OPERATION_CONTRACT: Invalid bundled operation catalog: "
        ));
        let bad_method = TWO_PARAMETERS.replace("PATCH", "BAD METHOD");
        assert_eq!(
            rejection(&bad_method, "svc.op", &[("id", "a"), ("idx", "b")]),
            "qnsi: api error 0 LOCAL_OPERATION_CONTRACT: invalid HTTP method"
        );
    }

    #[test]
    fn unknown_operations_and_invalid_parameters_are_rejected() {
        let prefix = "qnsi: api error 0 LOCAL_OPERATION_CONTRACT: ";
        assert_eq!(
            rejection(TWO_PARAMETERS, "svc.missing", &[]),
            format!("{prefix}Unknown operation ID")
        );
        assert_eq!(
            rejection(TWO_PARAMETERS, "svc.op", &[("id", "a")]),
            format!("{prefix}Required path parameters: [\"id\", \"idx\"]")
        );
        for invalid in ["", ".", ".."] {
            assert_eq!(
                rejection(TWO_PARAMETERS, "svc.op", &[("id", "a"), ("idx", invalid)]),
                format!("{prefix}Invalid or missing path parameter idx")
            );
        }
        assert_eq!(
            rejection(TWO_PARAMETERS, "svc.op", &[("id", "a"), ("other", "b")]),
            format!("{prefix}Invalid or missing path parameter idx")
        );
    }
}
