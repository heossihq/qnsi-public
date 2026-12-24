/**
 * QNSI Crypto-Inventory (CBOM) - asset catalogue, discovery runs,
 * deprecation policies, PQC migration readiness. Wraps
 * `services/crypto-inventory-service` (`/crypto/v1`).
 */

import type { Internal, RequestOptions } from "./_internal.js";
import { encodePathSegment } from "./path-segment.js";

const PATH_PREFIX = "/proxy/crypto/v1";

export interface DiscoverAssetsRequest {
	readonly source?: string;
	readonly targets?: readonly string[];
	readonly modes?: readonly string[];
	readonly options?: Record<string, unknown>;
}

/** A public key supplied for certificate issuance (base64 raw key bytes). */
export interface PkiSubjectKey {
	readonly algorithm: string;
	readonly publicKeyBase64: string;
}

export interface CreateCaRequest {
	/** Pure ML-DSA (`ml-dsa-44|65|87`) or an RFC 10073 composite name. */
	readonly algorithm: string;
	readonly commonName?: string;
	readonly organization?: string;
}

interface IssueCertificateFields {
	/** Authority algorithm; required when the tenant has more than one authority. */
	readonly authority?: string;
	readonly commonName: string;
	readonly organization?: string;
	readonly dnsNames?: readonly string[];
	readonly extendedKeyUsages?: readonly ("clientAuth" | "serverAuth" | "codeSigning")[];
	readonly lifetimeDays?: number;
}

export interface IssueCertificateRequest extends IssueCertificateFields {
	readonly subjectKey: PkiSubjectKey;
}

export interface IssueHybridCertificateRequest extends IssueCertificateFields {
	readonly pqcKey: PkiSubjectKey;
	/** Must be an ed25519 key. */
	readonly legacyKey: PkiSubjectKey;
}

export interface RevokeCertificateRequest {
	readonly authority?: string;
	/** RFC 5280 CRLReason (0-6, 9, 10). */
	readonly reason?: number;
}

export interface PkiArtifactOptions {
	/** Authority algorithm when the tenant has more than one authority. */
	readonly authority?: string;
}

export class CryptoInventoryClient {
	constructor(private readonly internal: Internal) {}

	listAssets(query?: RequestOptions["query"]) {
		return this.internal.request("GET", `${PATH_PREFIX}/assets`, undefined, { query });
	}

	getAsset(assetId: string) {
		return this.internal.request("GET", `${PATH_PREFIX}/assets/${assetId}`);
	}

	/** Backend authorization remains authoritative for an explicit tenant. */
	getAssetStats(tenantId?: string) {
		return this.internal.request("GET", `${PATH_PREFIX}/assets/stats`, undefined, {
			query: { tenantId },
		});
	}

	discoverAssets(req: DiscoverAssetsRequest, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/assets/discover`, req, opts);
	}

	/**
	 * Basic readiness summary (`/readiness`). For the scored PQC-migration
	 * attestation prefer {@link getPqcReadinessScore}.
	 */
	getReadinessScore(tenantId?: string) {
		return this.internal.request("GET", `${PATH_PREFIX}/readiness`, undefined, {
			query: { tenantId },
		});
	}

	/**
	 * PQC migration-readiness score for the tenant (0-100 with category
	 * breakdown) - the score behind a "PQC-ready" attestation.
	 */
	getPqcReadinessScore() {
		return this.internal.request("GET", `${PATH_PREFIX}/pqc-readiness/score`);
	}

	/** Actionable PQC-migration recommendations for the tenant. */
	getPqcReadinessRecommendations() {
		return this.internal.request("GET", `${PATH_PREFIX}/pqc-readiness/recommendations`);
	}

	/**
	 * Aggregated Cryptographic Bill of Materials for the tenant - the
	 * machine-verifiable inventory behind the conformance/attestation claim.
	 *
	 * The aggregate is QNSI's internal shape (`format: "qnsi-cbom-aggregate"`,
	 * `schemaVersion: 2`); its deprecated CycloneDX-shaped keys report CycloneDX
	 * 1.7. For a schema-conformant CycloneDX 1.7 document with Cryptography
	 * Registry identifiers and hybrid combiners, the service also exposes
	 * `GET /crypto/v1/cbom/cyclonedx`.
	 */
	getCbom(query?: RequestOptions["query"]) {
		return this.internal.request("GET", `${PATH_PREFIX}/cbom`, undefined, { query });
	}

	/** List discovery runs for the tenant. */
	listDiscoveryRuns(query?: RequestOptions["query"]) {
		return this.internal.request("GET", `${PATH_PREFIX}/discovery/runs`, undefined, { query });
	}

	/**
	 * Import a batch of cryptographic assets (scan output / inventory upload)
	 * into the tenant's CBOM.
	 */
	importAssets(body: Record<string, unknown>, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/assets/import`, body, opts);
	}

	/**
	 * Import a CycloneDX 1.6 or 1.7 CBOM (the parsed JSON document). Every
	 * `cryptographic-asset` component (algorithm, certificate, protocol,
	 * related-crypto-material) becomes an asset that keeps its `bom-ref` and
	 * dependency edges; material that is not a key or secret is returned in
	 * `skipped`. Re-importing the same document updates the same assets.
	 */
	importCbom(document: Record<string, unknown>, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/assets/import/cbom`, { document }, opts);
	}

	/**
	 * Import a CycloneDX (1.4 to 1.7) or SPDX 2.3 JSON SBOM. Components that are
	 * known cryptographic libraries become `library` assets with their version
	 * (algorithm "unknown", not assessed); every other component is returned in
	 * `notRecognised`.
	 */
	importSbom(document: Record<string, unknown>, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/assets/import/sbom`, { document }, opts);
	}

	/**
	 * Import a CSV inventory (header row required; columns documented in the
	 * crypto-inventory-service README). All-or-nothing: any invalid row returns
	 * 400 with every row error and stores nothing.
	 */
	importCsv(csv: string, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/assets/import/csv`, { csv }, opts);
	}

	/**
	 * Create a tenant private certificate authority. The signing key lives in
	 * kms-service. This is a private CA: PQC and composite private CA available;
	 * public browser trust in progress.
	 */
	createCa(req: CreateCaRequest, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/pki/authorities`, req, opts);
	}

	listCas() {
		return this.internal.request("GET", `${PATH_PREFIX}/pki/authorities`);
	}
	/**
	 * Create a single-use ACME external-account-binding credential. The response carries
	 * the key id and the HMAC key for the ACME client (`--eab-kid`, `--eab-hmac-key`);
	 * the HMAC key is returned once and cannot be read again.
	 */
	createAcmeCredential() {
		return this.internal.request("POST", `${PATH_PREFIX}/pki/acme/eab-credentials`, {});
	}
	/** ACME directory URL (RFC 8555) of the tenant authority. Public; accounts need a credential. */
	async getAcmeDirectoryUrl(): Promise<string> {
		const tenantId = await this.internal.resolveTenantId();
		return new URL(
			`/acme/${encodePathSegment(tenantId)}/directory`,
			`${this.internal.baseUrl}/`,
		).toString();
	}

	/**
	 * Issue a certificate over a public key you hold. Pass an idempotency key so a
	 * retry returns the same certificate.
	 */
	issueCertificate(req: IssueCertificateRequest, opts?: Pick<RequestOptions, "idempotencyKey">) {
		return this.internal.request("POST", `${PATH_PREFIX}/pki/certificates`, req, opts);
	}

	/** Issue a linked post-quantum and Ed25519 certificate pair for one identity. */
	issueHybridCertificate(
		req: IssueHybridCertificateRequest,
		opts?: Pick<RequestOptions, "idempotencyKey">,
	) {
		return this.internal.request("POST", `${PATH_PREFIX}/pki/certificates/hybrid`, req, opts);
	}

	/** Revoke a certificate by serial number; a hybrid pair is revoked together. */
	revokeCertificate(serialNumber: string, req: RevokeCertificateRequest = {}) {
		return this.internal.request(
			"POST",
			`${PATH_PREFIX}/pki/certificates/${encodePathSegment(serialNumber)}/revoke`,
			req,
		);
	}

	listCertificates(query?: RequestOptions["query"]) {
		return this.internal.request("GET", `${PATH_PREFIX}/pki/certificates`, undefined, { query });
	}

	getCertificate(serialNumber: string, query?: RequestOptions["query"]) {
		return this.internal.request(
			"GET",
			`${PATH_PREFIX}/pki/certificates/${encodePathSegment(serialNumber)}`,
			undefined,
			{ query },
		);
	}

	/** Sign and store a fresh CRL for an authority. */
	publishCrl(req: PkiArtifactOptions = {}) {
		return this.internal.request("POST", `${PATH_PREFIX}/pki/crl/publish`, req);
	}

	/** URL of the tenant CRL (DER). Public, no credential needed to fetch it. */
	async getCrlUrl(opts: PkiArtifactOptions = {}): Promise<string> {
		return publicPkiUrl(this.internal, "crl.der", opts);
	}

	/** URL of the tenant OCSP responder (POST application/ocsp-request). */
	async getOcspUrl(opts: PkiArtifactOptions = {}): Promise<string> {
		return publicPkiUrl(this.internal, "ocsp", opts);
	}

	/** URL of the tenant CA certificate (PEM). */
	async getCaCertificateUrl(opts: PkiArtifactOptions = {}): Promise<string> {
		return publicPkiUrl(this.internal, "ca.pem", opts);
	}
}

async function publicPkiUrl(
	internal: Internal,
	artifact: string,
	opts: PkiArtifactOptions,
): Promise<string> {
	const tenantId = await internal.resolveTenantId();
	const url = new URL(`/pki/${encodePathSegment(tenantId)}/${artifact}`, `${internal.baseUrl}/`);
	if (opts.authority !== undefined) {
		url.searchParams.set("authority", opts.authority);
	}
	return url.toString();
}
