/**
 * `@heossihq/qnsi` - official Node.js / TypeScript SDK for the
 * Quantum-Native Security Infrastructure.
 *
 * Single package covering vault, kms, audit, auth, tenant, access,
 * billing, crypto-inventory, storage, search, and ai-orchestrator,
 * plus webhook signature verification.
 *
 * @example
 * ```ts
 * import { QnsiClient } from "@heossihq/qnsi";
 *
 * const qnsi = new QnsiClient({ apiKey: process.env.QNSI_API_KEY! });
 *
 * // Vault
 * const secret = await qnsi.vault.createSecret({
 *   name: "openai-api-key",
 *   payloadB64: Buffer.from("sk-...").toString("base64"),
 *   algorithm: "ml-kem-768",
 * });
 *
 * // KMS
 * const key = await qnsi.kms.createKey({ algorithm: "ml-dsa-65", purpose: "signing" });
 * const sig = await qnsi.kms.sign(key.keyId, new TextEncoder().encode("hello"));
 *
 * // Audit
 * await qnsi.audit.logEvent({
 *   eventType: "model.inference",
 *   payload: { modelId: "gpt-4o", latencyMs: 412 },
 * });
 * ```
 *
 * Sign up for a free QNSI account at https://cloud.qnsi.heossi.com/auth.
 */

export type { RequestOptions } from "./_internal.js";
export {
	AccessClient,
	type AssignRoleRequest,
	type CheckPermissionRequest,
	type CreateRoleRequest,
} from "./access.js";
export {
	AiClient,
	type DeployModelRequest,
	type InferenceRequest,
	type RegisterArtifactRequest,
	type RegisterModelRequest,
	type SubmitWorkloadRequest,
	type UpdateModelRequest,
} from "./ai.js";
export { AuditClient, type LogEventRequest } from "./audit.js";
export { AuthClient, type LoginRequest } from "./auth.js";
export {
	BillingClient,
	type BillingSecurityEnvelope,
	type BillingSignature,
	type IngestMeterRequest,
	type ListInvoicesQuery,
} from "./billing.js";
// QnsiClient is canonical; the deprecated client alias remains as a
// @deprecated back-compat alias for consumers on the pre-rebrand name.
export {
	QnsiClient,
	/** @deprecated Use `QnsiClient`. Kept for pre-rebrand consumers. */
	QnsiClient as QnspClient,
	type QnsiClientOptions,
	/** @deprecated Use `QnsiClientOptions`. */
	type QnsiClientOptions as QnspClientOptions,
} from "./client.js";
export {
	type CreateCaRequest,
	CryptoInventoryClient,
	type DiscoverAssetsRequest,
	type IssueCertificateRequest,
	type IssueHybridCertificateRequest,
	type PkiArtifactOptions,
	type PkiSubjectKey,
	type RevokeCertificateRequest,
} from "./crypto-inventory.js";
export {
	QnsiApiError,
	/** @deprecated Use `QnsiApiError`. */
	QnsiApiError as QnspApiError,
	QnsiAuthError,
	/** @deprecated Use `QnsiAuthError`. */
	QnsiAuthError as QnspAuthError,
	QnsiError,
	/** @deprecated Use `QnsiError`. */
	QnsiError as QnspError,
	QnsiNetworkError,
	/** @deprecated Use `QnsiNetworkError`. */
	QnsiNetworkError as QnspNetworkError,
	QnsiWebhookError,
	/** @deprecated Use `QnsiWebhookError`. */
	QnsiWebhookError as QnspWebhookError,
} from "./errors.js";
export * from "./generated/index.js";
export { QNSI_OPERATIONS, type QnsiOperation } from "./generated/operations.js";
export {
	type CreateKeyRequest,
	type HspkSealRequest,
	type HspkSealResponse,
	type HspkSignRequest,
	KmsClient,
	type KmsKeyResource,
	type SealedPqcKey,
} from "./kms.js";
export {
	type CreateIndexRequest,
	type QueryRequest,
	SearchClient,
	type Vector,
} from "./search.js";
export { type PutObjectInput, StorageClient } from "./storage.js";
export {
	type CreateTenantRequest,
	TenantClient,
	type TenantSecurityEnvelope,
	type TenantSignature,
	type UpdateTenantRequest,
} from "./tenant.js";
// Service classes - exported so callers can construct mocks for testing.
export {
	type CreateSecretRequest,
	type DynamicCredentialsRequest,
	type DynamicSecretConfigRequest,
	VaultClient,
} from "./vault.js";
export {
	MAX_WEBHOOK_SKEW_MS,
	parseQnsiWebhook,
	/** @deprecated Use `parseQnsiWebhook`. */
	parseQnsiWebhook as parseQnspWebhook,
	type QnsiWebhookEvent,
	/** @deprecated Use `QnsiWebhookEvent`. */
	type QnsiWebhookEvent as QnspWebhookEvent,
	verifyQnsiWebhookSignature,
	/** @deprecated Use `verifyQnsiWebhookSignature`. */
	verifyQnsiWebhookSignature as verifyQnspWebhookSignature,
} from "./webhooks.js";
