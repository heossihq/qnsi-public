import { readFileSync } from "node:fs";

import { sha3_256 } from "@noble/hashes/sha3.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";

import {
	MAX_WEBHOOK_SKEW_MS,
	type ParseQnsiWebhookInput,
	parseQnsiWebhook,
	QNSI_WEBHOOK_HEADERS,
	QNSI_WEBHOOK_SIGNATURE_ALGORITHM,
	QNSI_WEBHOOK_SIGNING_KEYS,
	QnsiWebhookError,
} from "./index.js";

/** Shared cross-SDK vector: a fixed-seed TEST key, not the production key. */
const vector = JSON.parse(
	readFileSync(new URL("./__fixtures__/webhook-test-vector.json", import.meta.url), "utf8"),
) as {
	keyId: string;
	publicKey: string;
	publicKeySha3_256: string;
	webhookId: string;
	timestamp: string;
	eventType: string;
	signatureHeader: string;
	bodyBase64: string;
};

const PRODUCTION_FINGERPRINT = "13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5";
const body = new Uint8Array(Buffer.from(vector.bodyBase64, "base64"));
const now = new Date(vector.timestamp);
const keys = { [vector.keyId]: vector.publicKey };

function headers(overrides: Record<string, string | undefined> = {}): Record<string, string> {
	const all: Record<string, string | undefined> = {
		"X-QNSI-Webhook-Id": vector.webhookId,
		"X-QNSI-Webhook-Timestamp": vector.timestamp,
		"X-QNSI-Event-Type": vector.eventType,
		"X-QNSI-Signature-Key-Id": vector.keyId,
		"X-QNSI-Signature": vector.signatureHeader,
		...overrides,
	};
	return Object.fromEntries(
		Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined),
	);
}

function parse(overrides: Partial<ParseQnsiWebhookInput> = {}) {
	return parseQnsiWebhook({ body, headers: headers(), publicKeys: keys, now, ...overrides });
}

function reason(run: () => unknown): string {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(QnsiWebhookError);
		return (error as QnsiWebhookError).reason;
	}
	throw new Error("expected a QnsiWebhookError");
}

/** A delivery signed in the test with a fresh key, for the parse-stage cases. */
function signedDelivery(rawBody: string, eventType = "security.threat.detected.v1") {
	const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(7));
	const id = "11111111-2222-4333-8444-555555555555";
	const message = Buffer.concat([
		Buffer.from(`qnsi-webhook-v1\n${id}\n${vector.timestamp}\n`),
		Buffer.from(rawBody),
	]);
	const signature = Buffer.from(ml_dsa65.sign(message, secretKey)).toString("base64");
	return {
		body: rawBody,
		publicKeys: { "test-key": publicKey },
		headers: {
			"x-qnsi-webhook-id": id,
			"x-qnsi-webhook-timestamp": vector.timestamp,
			"x-qnsi-event-type": eventType,
			"x-qnsi-signature-key-id": "test-key",
			"x-qnsi-signature": [`ML-DSA-65=${signature}`],
		},
		now,
	};
}

describe("parseQnsiWebhook", () => {
	it("verifies the shared test vector and returns the typed event", () => {
		const event = parse();
		expect(event).toEqual({
			webhookId: vector.webhookId,
			eventId: "0b8f4f8e-2f5e-4a59-8f2d-3c1d9e6a7b10",
			eventType: "security.threat.detected.v1",
			occurredAt: "2026-12-13T09:29:58.000Z",
			tenantId: "00000000-0000-4000-8000-000000000001",
			apiVersion: "2026-12-13",
			payload: { alertId: "a1", severity: "high", title: "Test alert" },
			keyId: vector.keyId,
		});
	});

	it("accepts a string body and raw key bytes", () => {
		const event = parse({
			body: Buffer.from(body).toString("utf8"),
			publicKeys: { [vector.keyId]: new Uint8Array(Buffer.from(vector.publicKey, "base64")) },
		});
		expect(event.eventType).toBe(vector.eventType);
	});

	it("rejects a flipped body byte and a flipped signature byte", () => {
		const tampered = new Uint8Array(body);
		tampered[10] = (tampered[10] as number) ^ 0x01;
		expect(reason(() => parse({ body: tampered }))).toBe("signature mismatch");

		const sig = Buffer.from(vector.signatureHeader.slice("ML-DSA-65=".length), "base64");
		sig[100] = (sig[100] as number) ^ 0x01;
		expect(
			reason(() =>
				parse({ headers: headers({ "X-QNSI-Signature": `ML-DSA-65=${sig.toString("base64")}` }) }),
			),
		).toBe("signature mismatch");
	});

	it("binds the signature to the delivery id and timestamp", () => {
		expect(reason(() => parse({ headers: headers({ "X-QNSI-Webhook-Id": "other-id" }) }))).toBe(
			"signature mismatch",
		);
		expect(
			reason(() =>
				parse({ headers: headers({ "X-QNSI-Webhook-Timestamp": "2026-12-13T09:30:01.000Z" }) }),
			),
		).toBe("signature mismatch");
	});

	it("refuses an unknown key id", () => {
		expect(
			reason(() => parse({ headers: headers({ "X-QNSI-Signature-Key-Id": "someone-else" }) })),
		).toBe('unknown signing key id "someone-else"');
		expect(
			reason(() => parse({ headers: headers({ "X-QNSI-Signature-Key-Id": "toString" }) })),
		).toBe('unknown signing key id "toString"');
	});

	it("refuses malformed signatures and keys", () => {
		expect(reason(() => parse({ headers: headers({ "X-QNSI-Signature": "sha256=abcd" }) }))).toBe(
			"signature header must start with 'ML-DSA-65='",
		);
		expect(
			reason(() => parse({ headers: headers({ "X-QNSI-Signature": "ML-DSA-65=AAAA" }) })),
		).toBe("signature must be 3309 bytes");
		expect(
			reason(() => parse({ headers: headers({ "X-QNSI-Signature": "ML-DSA-65=not base64!" }) })),
		).toBe("signature is not valid base64");
		expect(reason(() => parse({ publicKeys: { [vector.keyId]: "AAAA" } }))).toBe(
			"public key must be 1952 bytes",
		);
		expect(reason(() => parse({ publicKeys: { [vector.keyId]: "AAA" } }))).toBe(
			"public key is not valid base64",
		);
	});

	it("requires every signature header", () => {
		for (const name of [
			"X-QNSI-Webhook-Id",
			"X-QNSI-Webhook-Timestamp",
			"X-QNSI-Signature",
			"X-QNSI-Signature-Key-Id",
		]) {
			expect(reason(() => parse({ headers: headers({ [name]: undefined }) }))).toBe(
				`missing ${name.toLowerCase()} header`,
			);
		}
		expect(reason(() => parse({ headers: headers({ "X-QNSI-Webhook-Id": "" }) }))).toBe(
			"missing x-qnsi-webhook-id header",
		);
	});

	it("enforces the replay window", () => {
		const late = new Date(now.getTime() + MAX_WEBHOOK_SKEW_MS + 1);
		expect(reason(() => parse({ now: late }))).toBe("timestamp is too old");
		const early = new Date(now.getTime() - MAX_WEBHOOK_SKEW_MS - 1);
		expect(reason(() => parse({ now: early }))).toBe("timestamp is in the future");
		expect(parse({ now: late, maxSkewMs: MAX_WEBHOOK_SKEW_MS + 1 }).eventId).toBeTruthy();
		expect(
			reason(() => parse({ headers: headers({ "X-QNSI-Webhook-Timestamp": "yesterday" }) })),
		).toBe("timestamp is not RFC 3339");
		expect(reason(() => parseQnsiWebhook({ body, headers: headers(), publicKeys: keys }))).toBe(
			"timestamp is too old",
		);
	});

	it("checks the event type header against the body, when present", () => {
		expect(
			reason(() => parse({ headers: headers({ "X-QNSI-Event-Type": "tenant.tier.changed.v1" }) })),
		).toBe("event type header does not match the body");
		expect(parse({ headers: headers({ "X-QNSI-Event-Type": undefined }) }).eventType).toBe(
			vector.eventType,
		);
	});

	it("parses only after the signature verifies", () => {
		expect(reason(() => parseQnsiWebhook(signedDelivery("not-json")))).toBe(
			"body is not valid JSON",
		);
		expect(reason(() => parseQnsiWebhook(signedDelivery("[1,2]")))).toBe(
			"body is not a JSON object",
		);
		expect(reason(() => parseQnsiWebhook(signedDelivery("null")))).toBe(
			"body is not a JSON object",
		);
		expect(
			reason(() =>
				parseQnsiWebhook(signedDelivery(JSON.stringify({ event_id: "e", event_type: 4 }))),
			),
		).toBe("missing event_type");
		expect(
			reason(() =>
				parseQnsiWebhook(
					signedDelivery(JSON.stringify({ event_type: "security.threat.detected.v1" })),
				),
			),
		).toBe("missing event_id");
		const minimal = parseQnsiWebhook(
			signedDelivery(
				JSON.stringify({ event_type: "security.threat.detected.v1", event_id: "e", payload: [] }),
			),
		);
		expect(minimal).toMatchObject({ occurredAt: "", tenantId: "", apiVersion: "", payload: {} });
	});

	it("trusts only the production key by default", () => {
		expect(Object.keys(QNSI_WEBHOOK_SIGNING_KEYS)).toEqual(["qnsi-webhook-2026-12"]);
		const production = Buffer.from(
			QNSI_WEBHOOK_SIGNING_KEYS["qnsi-webhook-2026-12"] as string,
			"base64",
		);
		expect(production.length).toBe(1952);
		expect(Buffer.from(sha3_256(production)).toString("hex")).toBe(PRODUCTION_FINGERPRINT);
		expect(Buffer.from(sha3_256(Buffer.from(vector.publicKey, "base64"))).toString("hex")).toBe(
			vector.publicKeySha3_256,
		);
		// The test vector's key id is not trusted by default ...
		expect(reason(() => parseQnsiWebhook({ body, headers: headers(), now }))).toBe(
			`unknown signing key id "${vector.keyId}"`,
		);
		// ... and the production key does not verify a delivery signed by another key.
		expect(
			reason(() =>
				parseQnsiWebhook({
					body,
					headers: headers({ "X-QNSI-Signature-Key-Id": "qnsi-webhook-2026-12" }),
					now,
				}),
			),
		).toBe("signature mismatch");
		expect(QNSI_WEBHOOK_SIGNATURE_ALGORITHM).toBe("ML-DSA-65");
		expect(QNSI_WEBHOOK_HEADERS.signature).toBe("x-qnsi-signature");
	});
});
