import { describe, expect, it } from "vitest";
import {
	ALGORITHM_LIFECYCLE_REGISTRY,
	type AlgorithmLifecycleStatus,
	isAlgorithmDeprecated,
	isAlgorithmPqcSafe,
	listAlgorithmsByStatus,
} from "./algorithm-lifecycle.js";

const STATUSES: readonly AlgorithmLifecycleStatus[] = [
	"NIST_FINAL",
	"NIST_DRAFT",
	"DEPRECATED",
	"FORBIDDEN",
	"CLASSICAL",
];

describe("lifecycle status predicates", () => {
	it("reports PQC safety only for NIST_FINAL and NIST_DRAFT entries", () => {
		for (const [id, meta] of Object.entries(ALGORITHM_LIFECYCLE_REGISTRY)) {
			const expected = meta.status === "NIST_FINAL" || meta.status === "NIST_DRAFT";
			expect(isAlgorithmPqcSafe(id), id).toBe(expected);
		}
	});

	it("covers each safe and unsafe status with a real registry entry", () => {
		const present = new Set(Object.values(ALGORITHM_LIFECYCLE_REGISTRY).map((m) => m.status));
		expect(present.has("NIST_FINAL")).toBe(true);
		expect(present.has("NIST_DRAFT")).toBe(true);
		expect(present.has("DEPRECATED")).toBe(true);
		expect(present.has("CLASSICAL")).toBe(true);
	});

	it("treats unknown algorithms as neither safe nor deprecated", () => {
		expect(isAlgorithmPqcSafe("no-such-algorithm")).toBe(false);
		expect(isAlgorithmDeprecated("no-such-algorithm")).toBe(false);
	});

	it("reports deprecation only for DEPRECATED and FORBIDDEN entries", () => {
		for (const [id, meta] of Object.entries(ALGORITHM_LIFECYCLE_REGISTRY)) {
			const expected = meta.status === "DEPRECATED" || meta.status === "FORBIDDEN";
			expect(isAlgorithmDeprecated(id), id).toBe(expected);
		}
	});

	it("lists algorithms by status with the id attached", () => {
		for (const status of STATUSES) {
			const listed = listAlgorithmsByStatus(status);
			const expectedIds = Object.entries(ALGORITHM_LIFECYCLE_REGISTRY)
				.filter(([, meta]) => meta.status === status)
				.map(([id]) => id);
			expect(listed.map((entry) => entry.id)).toEqual(expectedIds);
			for (const entry of listed) {
				expect(entry.status).toBe(status);
			}
		}
		expect(listAlgorithmsByStatus("NIST_FINAL").length).toBeGreaterThan(0);
	});
});
