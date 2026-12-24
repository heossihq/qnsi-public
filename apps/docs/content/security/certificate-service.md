---

title: Certificate Service
version: 0.0.1
last_updated: 2026-12-17
description: QNSI private certificate authority covering API issuance, CRL and OCSP revocation, ACME enrollment (in rollout), per-plan certificate limits, the Certificate capacity add-on, and the private-trust boundary.
copyright: © 2025 HEOSSI. All rights reserved.
license: BSL-1.1
source_files:

- /packages/pki/src/tier-profile.ts
- /packages/pricing/src/catalog.ts
- /services/pki-service/src/routes/acme.ts
- /services/pki-service/src/routes/pki-public.ts
- /services/pki-service/src/services/pki/authority-service.ts
- /services/pki-service/src/services/rbac.ts
- /packages/shared-kernel/src/roles.ts
- /services/billing-service/src/routes/billing.ts

---

The QNSI certificate service is a post-quantum private certificate authority (CA). Every tenant gets its own authority. The CA is included in every plan: there are no per-CA fees and no per-certificate fees.

Every certificate, CRL and OCSP response is signed with keys held in QNSI KMS, and every signature is verified before it is used. The CA holds no private key.

## Private trust only

QNSI certificates are private-trust certificates. They are trusted by the systems you configure to trust your QNSI authority, such as your services, devices and workloads. They are not trusted by public browsers. Public browser trust is in progress and is not available today.

Download your authority certificate and add it to the trust stores of the systems that must accept your certificates.

## Public endpoints

Each tenant publishes its own public material under `/pki/<tenantId>`. These endpoints return public data only. They accept an optional `authority` query parameter to choose between a tenant's authorities.

| Purpose                           | Method and path                  |
| --------------------------------- | -------------------------------- |
| Authority certificate (PEM)       | `GET /pki/<tenantId>/ca.pem`     |
| Certificate revocation list (DER) | `GET /pki/<tenantId>/crl.der`    |
| Certificate revocation list (PEM) | `GET /pki/<tenantId>/crl.pem`    |
| Trust manifest                    | `GET /pki/<tenantId>/trust.json` |
| OCSP responder                    | `POST /pki/<tenantId>/ocsp`      |

The authority view returned by the API lists these URLs for each authority, so clients never need to build them.

## Enrollment with ACME (in rollout)

ACME enrollment is in rollout and is not yet available. Issue certificates through the API below until it is announced as available.

Each tenant has its own ACME directory at `/acme/<tenantId>/directory`. The service implements the ACME resources `new-nonce`, `new-account`, `new-order`, `revoke-cert` and `key-change`, plus the account, order, finalize and authorization resources.

- Accounts use external account binding. Create credentials with `POST /crypto/v1/pki/acme/eab-credentials`.
- Names inside your QNSI namespace are authorized by your account binding and need no challenge.
- Every other name must pass an `http-01` or `dns-01` challenge. Wildcard names use `dns-01`.
- An order is refused when the plan does not allow the requested use, lifetime or domain.

## Issuing and revoking through the API

| Purpose                         | Method and path                                          | API-key scope |
| ------------------------------- | -------------------------------------------------------- | ------------- |
| Create an authority             | `POST /crypto/v1/pki/authorities`                        | `admin:pki`   |
| List authorities                | `GET /crypto/v1/pki/authorities`                         | none          |
| Issue a certificate             | `POST /crypto/v1/pki/certificates`                       | `write:pki`   |
| Issue a hybrid certificate pair | `POST /crypto/v1/pki/certificates/hybrid`                | `write:pki`   |
| List certificates               | `GET /crypto/v1/pki/certificates`                        | none          |
| List expiring certificates      | `GET /crypto/v1/pki/certificates/expiring`               | none          |
| Read one certificate            | `GET /crypto/v1/pki/certificates/<serialNumber>`         | none          |
| Revoke a certificate            | `POST /crypto/v1/pki/certificates/<serialNumber>/revoke` | `admin:pki`   |
| Publish a new CRL               | `POST /crypto/v1/pki/crl/publish`                        | `admin:pki`   |
| Create ACME credentials         | `POST /crypto/v1/pki/acme/eab-credentials`               | `admin:pki`   |

### API keys and scopes

A signed-in member can issue certificates, and a workspace administrator or owner can also create authorities, revoke, publish CRLs and create ACME credentials.

An API key starts with read access only. To let a key write to the certificate service, give it a scope when you create it (in the console, under API keys, or with `POST /auth/tokens`):

- `write:pki` lets the key issue certificates and hybrid certificate pairs.
- `admin:pki` lets the key create authorities, revoke certificates, publish CRLs and create ACME credentials. It does not include issuing; give both scopes for both.

A key can never hold more than its owner. A member can create a key with `write:pki` but not with `admin:pki`. If the owner later loses the role, the key loses the scope too. A request without the scope is refused with `403`.

Revocation, CRL publication and OCSP never depend on your certificate count or plan.

## Plans and limits

What changes by plan is what a certificate may assert and how many can be valid at the same time.

| Plan                                      | Maximum lifetime | Own domains | Allowed uses                           | Active certificates |
| ----------------------------------------- | ---------------- | ----------- | -------------------------------------- | ------------------- |
| Free                                      | 7 days           | No          | Client auth                            | 5                   |
| Dev Starter, Dev Pro, Dev Elite, Dev Team | 30 days          | No          | Client auth, Server auth               | 50                  |
| Business Team, Advanced, Elite            | 90 days          | Yes         | Client auth, Server auth               | 500                 |
| Enterprise Standard, Pro, Elite           | 365 days         | Yes         | Client auth, Server auth, Code signing | 5,000               |

"Own domains" means names you have proven you own. On plans without own domains, certificates are limited to names inside your QNSI namespace, including server auth certificates on Dev plans.

The CA reads the plan from your tenant record. A plan name it does not recognise is refused with `403 PKI_PLAN_UNRECOGNISED`. It is never treated as Free. If the plan cannot be resolved, issuance is refused with `503 PKI_PLAN_UNAVAILABLE`.

## Certificate capacity add-on

Certificate capacity raises your active-certificate limit by 1,000 per unit. It costs USD 99 per month per unit.

- Units stack. Set `quantity` when you enable the add-on at `POST /billing/addons/enable`; enabling it again with a different `quantity` sets the new absolute number of units.
- It is available on every paid plan. It is not offered on Free, and a Free tenant ignores any capacity.
- Increasing units takes effect immediately and Stripe prorates the charge.
- The effective limit is your plan limit plus 1,000 for each unit.

The CA asks billing for your purchased capacity only when issuance would pass your plan limit. If billing cannot answer, issuance past the plan limit is refused with `503 PKI_CAPACITY_UNAVAILABLE`. Issuance within the plan limit does not depend on billing.

## Over the limit, removing capacity and downgrades

QNSI never revokes a certificate automatically because of a plan change.

- When you remove units, or the plan changes, the limit drops immediately and Stripe credits unused time on removed units.
- Existing certificates stay valid until they expire or you revoke them.
- While your active count is at or above the limit, new issuance is refused with `403 PKI_QUOTA_EXCEEDED`. The message states your active count and your effective limit.
- Issuance resumes when expiry or revocation brings the active count under the limit.

See [Quotas](../limits/quotas) for the other tenant quotas.
