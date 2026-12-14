/**
 * QNSI webhook verification.
 *
 * QNSI signs every webhook delivery with ML-DSA-65 (FIPS 204). The signature covers the
 * delivery id, the timestamp and the exact body bytes:
 *
 *   "qnsi-webhook-v1" LF X-QNSI-Webhook-Id LF X-QNSI-Webhook-Timestamp LF <raw body>
 *
 * Verify with the published public key before parsing JSON. The receiver holds nothing
 * secret, so a leaked receiver configuration cannot be used to forge a delivery.
 */

import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

import { QnsiWebhookError } from "./errors.js";

/** Default replay-protection window: 5 minutes. */
export const MAX_WEBHOOK_SKEW_MS = 5 * 60 * 1000;

/** The only signature algorithm QNSI webhook deliveries use. */
export const QNSI_WEBHOOK_SIGNATURE_ALGORITHM = "ML-DSA-65";

/** Header names, lower case as Node.js presents them. */
export const QNSI_WEBHOOK_HEADERS = {
	id: "x-qnsi-webhook-id",
	timestamp: "x-qnsi-webhook-timestamp",
	eventType: "x-qnsi-event-type",
	keyId: "x-qnsi-signature-key-id",
	signature: "x-qnsi-signature",
} as const;

const SIGNATURE_PREFIX = `${QNSI_WEBHOOK_SIGNATURE_ALGORITHM}=`;
const SIGNATURE_BYTES = 3309;
const PUBLIC_KEY_BYTES = 1952;
const MESSAGE_VERSION = "qnsi-webhook-v1";

/**
 * The QNSI production webhook signing keys, by key id. `qnsi-webhook-2026-12` has the
 * SHA3-256 fingerprint 13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5,
 * as published at https://docs.qnsi.heossi.com/integrations/webhooks and served by
 * GET /proxy/security/v1/webhooks/signing-keys.
 */
export const QNSI_WEBHOOK_SIGNING_KEYS: Readonly<Record<string, string>> = Object.freeze({
	"qnsi-webhook-2026-12":
		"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",
});

export interface QnsiWebhookEvent {
	/** X-QNSI-Webhook-Id: the delivery id, the same on every retry. Use it to de-duplicate. */
	readonly webhookId: string;
	readonly eventId: string;
	readonly eventType: string;
	readonly occurredAt: string;
	readonly tenantId: string;
	readonly apiVersion: string;
	readonly payload: Record<string, unknown>;
	/** The id of the key that signed the delivery. */
	readonly keyId: string;
}

export interface ParseQnsiWebhookInput {
	/** The raw request body, exactly as received. */
	readonly body: Uint8Array | string;
	/** Request headers. Names are matched case-insensitively. */
	readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
	/**
	 * Trusted public keys, key id to raw ML-DSA-65 public key (bytes or standard base64).
	 * When given, ONLY these keys are trusted. Defaults to `QNSI_WEBHOOK_SIGNING_KEYS`.
	 */
	readonly publicKeys?: Readonly<Record<string, Uint8Array | string>>;
	readonly maxSkewMs?: number;
	readonly now?: Date;
}

function header(headers: ParseQnsiWebhookInput["headers"], name: string): string | undefined {
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() !== name) continue;
		const first = Array.isArray(value) ? value[0] : value;
		return typeof first === "string" && first.length > 0 ? first : undefined;
	}
	return undefined;
}

function requireHeader(headers: ParseQnsiWebhookInput["headers"], name: string): string {
	const value = header(headers, name);
	if (value === undefined) throw new QnsiWebhookError(`missing ${name} header`);
	return value;
}

function toBytes(value: Uint8Array | string, what: string): Uint8Array {
	if (typeof value !== "string") return value;
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
		throw new QnsiWebhookError(`${what} is not valid base64`);
	}
	return new Uint8Array(Buffer.from(value, "base64"));
}

/**
 * Verify a QNSI webhook delivery and return the typed event. Throws `QnsiWebhookError`
 * on any failure: a missing header, an unknown key id, a malformed or wrong signature, a
 * timestamp outside the replay window, or a body that is not a QNSI event.
 */
export function parseQnsiWebhook(input: ParseQnsiWebhookInput): QnsiWebhookEvent {
	const webhookId = requireHeader(input.headers, QNSI_WEBHOOK_HEADERS.id);
	const timestamp = requireHeader(input.headers, QNSI_WEBHOOK_HEADERS.timestamp);
	const signatureHeader = requireHeader(input.headers, QNSI_WEBHOOK_HEADERS.signature);
	const keyId = requireHeader(input.headers, QNSI_WEBHOOK_HEADERS.keyId);

	const keys = input.publicKeys ?? QNSI_WEBHOOK_SIGNING_KEYS;
	if (!Object.hasOwn(keys, keyId)) {
		throw new QnsiWebhookError(`unknown signing key id ${JSON.stringify(keyId)}`);
	}
	const publicKey = toBytes(keys[keyId] as Uint8Array | string, "public key");
	if (publicKey.length !== PUBLIC_KEY_BYTES) {
		throw new QnsiWebhookError(`public key must be ${PUBLIC_KEY_BYTES} bytes`);
	}

	if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) {
		throw new QnsiWebhookError(`signature header must start with '${SIGNATURE_PREFIX}'`);
	}
	const signature = toBytes(signatureHeader.slice(SIGNATURE_PREFIX.length), "signature");
	if (signature.length !== SIGNATURE_BYTES) {
		throw new QnsiWebhookError(`signature must be ${SIGNATURE_BYTES} bytes`);
	}

	const signedAt = Date.parse(timestamp);
	if (Number.isNaN(signedAt)) throw new QnsiWebhookError("timestamp is not RFC 3339");
	const skewMs = input.maxSkewMs ?? MAX_WEBHOOK_SKEW_MS;
	const delta = (input.now ?? new Date()).getTime() - signedAt;
	if (delta > skewMs) throw new QnsiWebhookError("timestamp is too old");
	if (-delta > skewMs) throw new QnsiWebhookError("timestamp is in the future");

	const body = typeof input.body === "string" ? new TextEncoder().encode(input.body) : input.body;
	const prefix = new TextEncoder().encode(`${MESSAGE_VERSION}\n${webhookId}\n${timestamp}\n`);
	const message = new Uint8Array(prefix.length + body.length);
	message.set(prefix, 0);
	message.set(body, prefix.length);
	if (!ml_dsa65.verify(signature, message, publicKey)) {
		throw new QnsiWebhookError("signature mismatch");
	}

	let raw: unknown;
	try {
		raw = JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new QnsiWebhookError("body is not valid JSON");
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		throw new QnsiWebhookError("body is not a JSON object");
	}
	const obj = raw as Record<string, unknown>;
	const eventType = obj["event_type"];
	const eventId = obj["event_id"];
	if (typeof eventType !== "string") throw new QnsiWebhookError("missing event_type");
	if (typeof eventId !== "string") throw new QnsiWebhookError("missing event_id");
	const headerEventType = header(input.headers, QNSI_WEBHOOK_HEADERS.eventType);
	if (headerEventType !== undefined && headerEventType !== eventType) {
		throw new QnsiWebhookError("event type header does not match the body");
	}
	const text = (key: string): string => {
		const value = obj[key];
		return typeof value === "string" ? value : "";
	};
	const payloadRaw = obj["payload"];
	const payload =
		payloadRaw && typeof payloadRaw === "object" && !Array.isArray(payloadRaw)
			? (payloadRaw as Record<string, unknown>)
			: {};
	return {
		webhookId,
		eventId,
		eventType,
		occurredAt: text("occurred_at"),
		tenantId: text("tenant_id"),
		apiVersion: text("api_version"),
		payload,
		keyId,
	};
}
