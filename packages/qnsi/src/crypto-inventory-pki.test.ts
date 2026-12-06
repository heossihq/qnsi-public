import { afterEach, describe, expect, it, vi } from "vitest";
import { Internal } from "./_internal.js";
import { CryptoInventoryClient } from "./crypto-inventory.js";

const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

afterEach(() => vi.restoreAllMocks());

function fixture() {
	const internal = new Internal({
		apiKey: "local-contract-fixture",
		baseUrl: "https://api.example.test/",
	});
	const tenant = vi.spyOn(internal, "resolveTenantId").mockResolvedValue(TENANT);
	const request = vi.spyOn(internal, "request").mockResolvedValue({ ok: true });
	return { client: new CryptoInventoryClient(internal), tenant, request };
}

describe("CryptoInventoryClient private CA methods", () => {
	it("creates and lists authorities", async () => {
		const { client, request } = fixture();
		await client.createCa({ algorithm: "ml-dsa-65" });
		await client.listCas();
		expect(request).toHaveBeenNthCalledWith(
			1,
			"POST",
			"/proxy/crypto/v1/pki/authorities",
			{ algorithm: "ml-dsa-65" },
			undefined,
		);
		expect(request).toHaveBeenNthCalledWith(2, "GET", "/proxy/crypto/v1/pki/authorities");
	});

	it("issues pure and hybrid certificates with the idempotency key", async () => {
		const { client, request } = fixture();
		const key = { algorithm: "ml-dsa-65", publicKeyBase64: "AAAA" };
		await client.issueCertificate(
			{ commonName: `svc.${TENANT}.svc.qnsi`, subjectKey: key },
			{ idempotencyKey: "issue-0001" },
		);
		await client.issueHybridCertificate(
			{
				commonName: `svc.${TENANT}.svc.qnsi`,
				pqcKey: key,
				legacyKey: { algorithm: "ed25519", publicKeyBase64: "BBBB" },
			},
			{ idempotencyKey: "issue-0002" },
		);
		expect(request.mock.calls[0]?.[1]).toBe("/proxy/crypto/v1/pki/certificates");
		expect(request.mock.calls[0]?.[3]).toEqual({ idempotencyKey: "issue-0001" });
		expect(request.mock.calls[1]?.[1]).toBe("/proxy/crypto/v1/pki/certificates/hybrid");
		expect(request.mock.calls[1]?.[3]).toEqual({ idempotencyKey: "issue-0002" });
	});

	it("revokes, lists and reads certificates by encoded serial number", async () => {
		const { client, request } = fixture();
		await client.revokeCertificate("123", { reason: 1 });
		await client.revokeCertificate("124");
		await client.listCertificates({ limit: 10 });
		await client.getCertificate("125", { authority: "ml-dsa-65" });
		expect(request.mock.calls[0]).toEqual([
			"POST",
			"/proxy/crypto/v1/pki/certificates/123/revoke",
			{ reason: 1 },
		]);
		expect(request.mock.calls[1]?.[2]).toEqual({});
		expect(request.mock.calls[2]).toEqual([
			"GET",
			"/proxy/crypto/v1/pki/certificates",
			undefined,
			{ query: { limit: 10 } },
		]);
		expect(request.mock.calls[3]).toEqual([
			"GET",
			"/proxy/crypto/v1/pki/certificates/125",
			undefined,
			{ query: { authority: "ml-dsa-65" } },
		]);
	});

	it("refuses a dot-segment serial before any request", () => {
		const { client, request } = fixture();
		expect(() => client.revokeCertificate("..")).toThrow(TypeError);
		expect(() => client.getCertificate("..")).toThrow(TypeError);
		expect(request).not.toHaveBeenCalled();
	});

	it("creates an ACME binding credential and builds the tenant directory URL", async () => {
		const { client, request } = fixture();
		await client.createAcmeCredential();
		expect(request).toHaveBeenCalledWith("POST", "/proxy/crypto/v1/pki/acme/eab-credentials", {});
		expect(await client.getAcmeDirectoryUrl()).toBe(
			`https://api.example.test/acme/${TENANT}/directory`,
		);
	});

	it("publishes a CRL", async () => {
		const { client, request } = fixture();
		await client.publishCrl();
		await client.publishCrl({ authority: "ml-dsa-65" });
		expect(request.mock.calls[0]).toEqual(["POST", "/proxy/crypto/v1/pki/crl/publish", {}]);
		expect(request.mock.calls[1]?.[2]).toEqual({ authority: "ml-dsa-65" });
	});

	it("builds the public CRL, OCSP and CA certificate URLs from the activated tenant", async () => {
		const { client, request } = fixture();
		expect(await client.getCrlUrl()).toBe(`https://api.example.test/pki/${TENANT}/crl.der`);
		expect(await client.getOcspUrl({ authority: "ml-dsa-65" })).toBe(
			`https://api.example.test/pki/${TENANT}/ocsp?authority=ml-dsa-65`,
		);
		expect(await client.getCaCertificateUrl()).toBe(
			`https://api.example.test/pki/${TENANT}/ca.pem`,
		);
		expect(request).not.toHaveBeenCalled();
	});

	it("does not build a URL when the identity cannot be resolved", async () => {
		const { client, tenant } = fixture();
		tenant.mockRejectedValue(new Error("identity unavailable"));
		await expect(client.getCrlUrl()).rejects.toThrow("identity unavailable");
	});
});
