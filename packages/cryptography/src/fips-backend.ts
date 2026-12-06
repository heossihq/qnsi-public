/**
 * Item 10 - "fips-validated" key-backend descriptor for the provider layer.
 *
 * The tenant-selectable FIPS-mode backend is NOT a {@link PqcProvider}: a
 * PqcProvider returns raw key material and performs software PQC, whereas a
 * fips-validated key's operations are performed inside an external FIPS 140-3
 * validated module (AWS KMS HSM, AWS-LC FIPS, AWS CloudHSM) reached through the
 * crypto-engine `FipsValidatedBackend`. This descriptor is the additive,
 * dependency-free marker the provider layer and the kms-service key model use to
 * recognise and route a fips-validated key. The actual module adapter and the
 * fail-closed gate live in `@heossihq/qnsi-crypto-engine`; this package does not
 * import it so the published provider surface stays free of the private engine.
 *
 * Hard rule encoded here and enforced by the engine: a fips-validated key never
 * falls back to liboqs or noble. QNSI is never described as FIPS validated; only
 * the external module that performs the operation is, cited by certificate number.
 */

/** The reserved backend id a tenant selects for inherited-validation keys. */
export const FIPS_VALIDATED_BACKEND_ID = "fips-validated" as const;

/** The software providers a fips-validated key must never fall back to. */
export const FIPS_VALIDATED_FORBIDDEN_FALLBACKS = ["liboqs", "noble"] as const;

export interface FipsValidatedBackendDescriptor {
	readonly backendId: typeof FIPS_VALIDATED_BACKEND_ID;
	/** Operations run only inside an external FIPS 140-3 validated module. */
	readonly inheritedValidation: true;
	/** A fips-validated key never falls back to a software provider. */
	readonly failClosed: true;
	/** Software providers this backend must never route to. */
	readonly forbiddenFallbacks: readonly string[];
}

export const FIPS_VALIDATED_BACKEND: FipsValidatedBackendDescriptor = {
	backendId: FIPS_VALIDATED_BACKEND_ID,
	inheritedValidation: true,
	failClosed: true,
	forbiddenFallbacks: FIPS_VALIDATED_FORBIDDEN_FALLBACKS,
};

/** True when a key's recorded backend is the fips-validated inherited-validation backend. */
export function isFipsValidatedBackend(backendId: string | null | undefined): boolean {
	return backendId === FIPS_VALIDATED_BACKEND_ID;
}

/**
 * Guard used wherever a provider would be resolved for a fips-validated key: it
 * refuses any attempt to route such a key to a software provider, making the
 * no-fallback rule explicit at the call site.
 */
export function assertNoSoftwareFallbackForFips(backendId: string, providerName: string): void {
	if (!isFipsValidatedBackend(backendId)) {
		return;
	}
	if ((FIPS_VALIDATED_FORBIDDEN_FALLBACKS as readonly string[]).includes(providerName)) {
		throw new Error(
			`fips-validated keys never fall back to a software provider; refused routing to '${providerName}'`,
		);
	}
}
