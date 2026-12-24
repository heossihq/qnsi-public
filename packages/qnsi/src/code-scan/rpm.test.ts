import { describe, expect, it } from "vitest";
import {
	PAGE,
	rpmBerkeleyDatabase,
	rpmHeader,
	rpmPackage,
	rpmSqliteDatabase,
} from "../__fixtures__/rpm-databases.js";
import { parseRpmHeader, rpmBerkeleyPackages, rpmSqlitePackages } from "./rpm.js";

describe("parseRpmHeader", () => {
	it("reads name, version, release, epoch and arch", () => {
		expect(
			parseRpmHeader(
				rpmPackage("openssl-libs", "3.5.1", "1.el9", [
					[1003, 4, 1],
					[1022, 6, "aarch64"],
				]),
			),
		).toEqual({
			name: "openssl-libs",
			version: "3.5.1",
			release: "1.el9",
			epoch: 1,
			arch: "aarch64",
		});
		expect(parseRpmHeader(rpmPackage("bash"))).toMatchObject({ epoch: null, arch: null });
	});
	it("skips imported signing keys and headers without a name, ignores other tags", () => {
		expect(parseRpmHeader(rpmPackage("gpg-pubkey"))).toBeNull();
		expect(
			parseRpmHeader(
				rpmHeader([
					[1001, 6, "1"],
					[1002, 6, "1"],
				]),
			),
		).toBeNull();
		expect(
			parseRpmHeader(
				rpmHeader([
					[1000, 4, 7],
					[1001, 6, "1"],
					[1002, 6, "1"],
				]),
			),
		).toBeNull();
		expect(
			parseRpmHeader(
				rpmPackage("a", "1", "1", [
					[1004, 6, "summary"],
					[1003, 6, "x"],
					[1022, 4, 5],
				]),
			),
		).toMatchObject({
			epoch: null,
			arch: null,
		});
		const unterminated = rpmPackage("abc");
		unterminated[unterminated.length - 1] = 0x41;
		expect(parseRpmHeader(unterminated)?.release).toBe("1.el9A");
		const shortInt = rpmHeader([
			[1000, 6, "a"],
			[1001, 6, "1"],
			[1002, 6, "1"],
			[1003, 4, 0],
		]);
		expect(parseRpmHeader(shortInt.subarray(0, shortInt.length))?.epoch).toBe(0);
		const pastEnd = rpmHeader([
			[1000, 6, "a"],
			[1001, 6, "1"],
			[1002, 6, "1"],
		]);
		pastEnd.writeUInt32BE(99, 8 + 8);
		expect(parseRpmHeader(pastEnd)).toBeNull();
		const lateInt = rpmHeader([
			[1000, 6, "a"],
			[1001, 6, "1"],
			[1002, 6, "1"],
			[1003, 4, 2],
		]);
		lateInt.writeUInt32BE(lateInt.readUInt32BE(4) - 2, 8 + 3 * 16 + 8);
		expect(parseRpmHeader(lateInt)?.epoch).toBeNull();
	});
	it("refuses a truncated header", () => {
		expect(() => parseRpmHeader(Buffer.alloc(4))).toThrow("RPM header is truncated");
		expect(() => parseRpmHeader(rpmPackage("a").subarray(0, 20))).toThrow(
			"RPM header is truncated",
		);
		const huge = Buffer.alloc(8);
		huge.writeUInt32BE(200_000, 0);
		expect(() => parseRpmHeader(huge)).toThrow("RPM header is truncated");
	});
});

describe("rpmSqlitePackages", () => {
	it("reads every header in hnum order, including rows still in the write-ahead log", () => {
		const plain = rpmSqliteDatabase([
			rpmPackage("openssl"),
			rpmPackage("gpg-pubkey"),
			rpmPackage("gnutls"),
		]);
		expect(rpmSqlitePackages(plain.db).map((p) => p.name)).toEqual(["openssl", "gnutls"]);
		const logged = rpmSqliteDatabase([rpmPackage("nss")], true);
		expect(logged.wal?.length).toBeGreaterThan(0);
		expect(rpmSqlitePackages(logged.db, logged.wal).map((p) => p.name)).toEqual(["nss"]);
	});
	it("names a database it cannot read", () => {
		expect(() => rpmSqlitePackages(Buffer.from("not sqlite"))).toThrow(
			"rpmdb.sqlite could not be read",
		);
	});
});

describe("rpmBerkeleyPackages", () => {
	it("reads values from overflow chains in either byte order", () => {
		const blobs = [
			rpmPackage("openssl-libs", "1.0.2k", "24.amzn2", [[1022, 6, "x86_64".repeat(60)]]),
			rpmPackage("nss"),
		];
		expect(rpmBerkeleyPackages(rpmBerkeleyDatabase(blobs)).map((p) => p.name)).toEqual([
			"openssl-libs",
			"nss",
		]);
		expect(rpmBerkeleyPackages(rpmBerkeleyDatabase(blobs, false)).map((p) => p.name)).toEqual([
			"openssl-libs",
			"nss",
		]);
		const unsorted = rpmBerkeleyDatabase([rpmPackage("a")]);
		unsorted[PAGE + 25] = 2;
		expect(rpmBerkeleyPackages(unsorted)).toHaveLength(1);
	});
	it("refuses files that are not a readable hash database", () => {
		expect(() => rpmBerkeleyPackages(Buffer.alloc(100))).toThrow("truncated");
		expect(() => rpmBerkeleyPackages(Buffer.alloc(PAGE))).toThrow(
			"Not a Berkeley DB hash database",
		);
		const badSize = rpmBerkeleyDatabase([]);
		badSize.writeUInt32LE(1000, 20);
		expect(() => rpmBerkeleyPackages(badSize)).toThrow("invalid page size");
		badSize.writeUInt32LE(256, 20);
		expect(() => rpmBerkeleyPackages(badSize)).toThrow("invalid page size");
		badSize.writeUInt32LE(131072, 20);
		expect(() => rpmBerkeleyPackages(badSize)).toThrow("invalid page size");
		const encrypted = rpmBerkeleyDatabase([]);
		encrypted[24] = 1;
		expect(() => rpmBerkeleyPackages(encrypted)).toThrow("is encrypted");
		const outside = rpmBerkeleyDatabase([rpmPackage("a")]);
		outside.writeUInt32LE(99, PAGE + PAGE - 8 - 12 + 4);
		expect(() => rpmBerkeleyPackages(outside)).toThrow("points outside the file");
		const short = rpmBerkeleyDatabase([rpmPackage("a")]);
		short.writeUInt32LE(5000, PAGE + PAGE - 8 - 12 + 8);
		expect(() => rpmBerkeleyPackages(short)).toThrow("overflow chain is truncated");
	});
});
