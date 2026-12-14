//! QNSI Auth - password login, JWT session refresh/revocation, MFA, and
//! risk-based authentication, mapped to the REAL auth-service routes
//! (verified against production; mirrors the cloud portal + the JVM SDK).
//!
//! Two routing conventions:
//!  - `login` / `refresh_token` hit `/edge/auth/*` with credentials / refresh
//!    token in the body and NO auth header (the session does not exist yet);
//!  - `revoke` / `mfa_*` / `*risk*` are post-login ops on bare `/auth/*` and
//!    require the session JWT (Bearer) plus the `x-qnsi-tenant-id` header. Call
//!    [`Client::login`] first - this client caches the resulting session and
//!    uses it automatically.
//!
//! This convenience client does not yet provide dedicated WebAuthn or
//! federated-auth methods. The operation catalog includes those backend
//! routes, but catalog presence is not session-authenticated workflow
//! acceptance. Do not infer that the backend lacks these capabilities.

use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{Arc, Mutex};

use crate::activation::{parse_api_error, Activation};
use crate::errors::{ApiError, Error, NetworkError};

#[derive(Clone)]
pub struct Client {
    activation: Arc<Activation>,
    http: reqwest::Client,
    session: Arc<Mutex<Option<Session>>>,
}

/// A logged-in session (JWT + tenant), established by [`Client::login`] and used
/// automatically by the post-login operations.
#[derive(Debug, Clone)]
pub struct Session {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub tenant_id: String,
}

impl Client {
    pub fn new(activation: Arc<Activation>, http: reqwest::Client) -> Self {
        Self {
            activation,
            http,
            session: Arc::new(Mutex::new(None)),
        }
    }

    /// The current session, or `None` until [`Client::login`] succeeds.
    pub fn session(&self) -> Option<Session> {
        self.session.lock().unwrap().clone()
    }

    fn require_session(&self) -> Result<Session, Error> {
        self.session.lock().unwrap().clone().ok_or_else(|| {
            ApiError {
                status_code: 401,
                code: Some("NOT_LOGGED_IN".into()),
                message: "Not logged in: call auth().login(...) first".into(),
                body: None,
            }
            .into()
        })
    }

    /// Password login. `POST /edge/auth/login` (credentials in the body, no auth
    /// header). Caches the returned session so [`Client::revoke`],
    /// [`Client::mfa_challenge`], [`Client::evaluate_risk`], … authenticate
    /// automatically. Returns the raw response (accessToken / refreshToken / …).
    pub async fn login(&self, req: LoginRequest) -> Result<Value, Error> {
        let (url, request) = self.prepare(&Method::POST, "/edge/auth/login", None);
        let body = self.execute(Method::POST, url, request.json(&req)).await?;
        if let Some(access) = token_string(body.get("accessToken")) {
            *self.session.lock().unwrap() = Some(Session {
                access_token: access,
                refresh_token: token_string(body.get("refreshToken")),
                tenant_id: req.tenant_id.clone(),
            });
        }
        Ok(body)
    }

    /// Refresh the access token using a refresh token. `POST /edge/auth/token/refresh`.
    pub async fn refresh_token(&self, refresh_token: &str) -> Result<Value, Error> {
        #[derive(Serialize)]
        struct Body<'a> {
            #[serde(rename = "refreshToken")]
            refresh_token: &'a str,
        }
        let (url, request) = self.prepare(&Method::POST, "/edge/auth/token/refresh", None);
        let body = self
            .execute(Method::POST, url, request.json(&Body { refresh_token }))
            .await?;
        if let Some(access) = token_string(body.get("accessToken")) {
            let mut guard = self.session.lock().unwrap();
            if let Some(s) = guard.as_mut() {
                s.access_token = access;
                if let Some(r) = token_string(body.get("refreshToken")) {
                    s.refresh_token = Some(r);
                }
            }
        }
        Ok(body)
    }

    /// Revoke a refresh token (session). `POST /auth/token/revoke` (session-authenticated).
    pub async fn revoke(&self, refresh_token: &str) -> Result<(), Error> {
        let s = self.require_session()?;
        #[derive(Serialize)]
        struct Body<'a> {
            token: &'a str,
        }
        let (url, request) = self.prepare(&Method::POST, "/auth/token/revoke", Some(&s));
        let body = Body {
            token: refresh_token,
        };
        self.execute(Method::POST, url, request.json(&body)).await?;
        Ok(())
    }

    // ── MFA (session-authenticated) ──────────────────────────────────

    pub async fn mfa_challenge(
        &self,
        body: serde_json::Map<String, Value>,
    ) -> Result<Value, Error> {
        self.session_post("/auth/mfa/challenge", body).await
    }

    pub async fn mfa_verify(&self, body: serde_json::Map<String, Value>) -> Result<Value, Error> {
        self.session_post("/auth/mfa/verify", body).await
    }

    // ── Risk-based auth (session-authenticated) ──────────────────────

    pub async fn evaluate_risk(
        &self,
        body: serde_json::Map<String, Value>,
    ) -> Result<Value, Error> {
        self.session_post("/auth/risk/evaluate", body).await
    }

    pub async fn list_risk_policies(&self) -> Result<Value, Error> {
        let s = self.require_session()?;
        let (url, request) = self.prepare(&Method::GET, "/auth/risk/policies", Some(&s));
        self.execute(Method::GET, url, request).await
    }

    async fn session_post(
        &self,
        path: &str,
        body: serde_json::Map<String, Value>,
    ) -> Result<Value, Error> {
        let s = self.require_session()?;
        let (url, request) = self.prepare(&Method::POST, path, Some(&s));
        self.execute(Method::POST, url, request.json(&Value::Object(body)))
            .await
    }

    /// Request builder for the auth surface. `session = None` sends no auth
    /// header (pre-session login/refresh); `Some(session)` sends the session
    /// JWT as a Bearer token plus the `x-qnsi-tenant-id` header.
    fn prepare(
        &self,
        method: &Method,
        path: &str,
        session: Option<&Session>,
    ) -> (String, reqwest::RequestBuilder) {
        let url = format!("{}{}", self.activation.base_url(), path);
        let mut request = self
            .http
            .request(method.clone(), &url)
            .header("accept", "application/json");
        if let Some(s) = session {
            request = request
                .header("authorization", format!("Bearer {}", s.access_token))
                .header("x-qnsi-tenant-id", &s.tenant_id);
        }
        (url, request)
    }

    /// Send a prepared request. Mirrors the error handling of the shared
    /// `ServiceClient`. A body that cannot be serialized surfaces here as a
    /// send failure (reqwest defers JSON serialization errors to `send`).
    async fn execute(
        &self,
        method: Method,
        url: String,
        request: reqwest::RequestBuilder,
    ) -> Result<Value, Error> {
        let resp = request.send().await.map_err(|e| NetworkError {
            op: method.to_string(),
            url,
            cause: e.to_string(),
        })?;
        let status = resp.status();
        let resp_url = resp.url().to_string();
        let body_text = resp.text().await.map_err(|e| NetworkError {
            op: "read body".into(),
            url: resp_url,
            cause: e.to_string(),
        })?;
        if !status.is_success() {
            return Err(parse_api_error(status, &body_text).into());
        }
        if status == StatusCode::NO_CONTENT || body_text.is_empty() {
            return Ok(Value::Object(serde_json::Map::new()));
        }
        serde_json::from_str(&body_text).map_err(|_| {
            ApiError {
                status_code: status.as_u16(),
                code: None,
                message: "response is not valid JSON".into(),
                body: None,
            }
            .into()
        })
    }
}

impl std::fmt::Debug for Client {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AuthClient")
            .field(
                "logged_in",
                &self.session.lock().map(|g| g.is_some()).unwrap_or(false),
            )
            .finish()
    }
}

/// Tokens come back either as a bare string or as `{ "token": "…" }` (the
/// refresh token is the object form). Extract the string either way.
fn token_string(el: Option<&Value>) -> Option<String> {
    match el {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Object(o)) => o.get("token").and_then(|t| t.as_str()).map(str::to_string),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    #[serde(rename = "tenantId")]
    pub tenant_id: String,
}
