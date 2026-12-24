/**
 * RPM package databases, read without rpm:
 *   - rpmdb.sqlite (RHEL 9+, Fedora 33+, Rocky and Alma 9, Amazon Linux 2023): table
 *     Packages(hnum, blob), one header blob per package, read with node:sqlite.
 *   - Berkeley DB hash "Packages" (RHEL and CentOS 7 and 8, Amazon Linux 2): every key/value
 *     pair on the hash pages, with values on overflow page chains (Berkeley DB 5 page layout).
 * Each value is an RPM header blob (index count, data length, 16-byte index entries, data
 * store); NAME (1000), VERSION (1001), RELEASE (1002), EPOCH (1003) and ARCH (1022) are read.
 * The SUSE ndb format (Packages.db) is not read.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface RpmPackage {
	readonly name: string;
	readonly version: string;
	readonly release: string;
	readonly epoch: number | null;
	readonly arch: string | null;
}

const TAG = { NAME: 1000, VERSION: 1001, RELEASE: 1002, EPOCH: 1003, ARCH: 1022 } as const;
const TYPE_INT32 = 4;
const TYPE_STRING = 6;

/** Reads the fields QNSI needs from one RPM header blob. */
export function parseRpmHeader(blob: Buffer): RpmPackage | null {
	if (blob.length < 8) throw new Error("RPM header is truncated");
	const count = blob.readUInt32BE(0);
	const dataLength = blob.readUInt32BE(4);
	const store = 8 + count * 16;
	if (count > 100_000 || store + dataLength > blob.length)
		throw new Error("RPM header is truncated");
	const fields = new Map<number, string | number>();
	for (let i = 0; i < count; i++) {
		const entry = 8 + i * 16;
		const tag = blob.readUInt32BE(entry);
		const type = blob.readUInt32BE(entry + 4);
		const offset = blob.readUInt32BE(entry + 8);
		if (!Object.values(TAG).includes(tag as never) || offset >= dataLength) continue;
		const at = store + offset;
		if (type === TYPE_STRING) {
			const end = blob.indexOf(0, at);
			fields.set(
				tag,
				blob
					.subarray(at, end < 0 || end > store + dataLength ? store + dataLength : end)
					.toString("utf8"),
			);
		} else if (type === TYPE_INT32 && at + 4 <= store + dataLength) {
			fields.set(tag, blob.readUInt32BE(at));
		}
	}
	const name = fields.get(TAG.NAME);
	const version = fields.get(TAG.VERSION);
	const release = fields.get(TAG.RELEASE);
	if (typeof name !== "string" || typeof version !== "string" || typeof release !== "string")
		return null;
	// gpg-pubkey entries are imported signing keys, not installed software.
	if (name === "gpg-pubkey") return null;
	const epoch = fields.get(TAG.EPOCH);
	const arch = fields.get(TAG.ARCH);
	return {
		name,
		version,
		release,
		epoch: typeof epoch === "number" ? epoch : null,
		arch: typeof arch === "string" ? arch : null,
	};
}

function collect(blobs: Iterable<Buffer>): RpmPackage[] {
	const out: RpmPackage[] = [];
	for (const blob of blobs) {
		const pkg = parseRpmHeader(blob);
		if (pkg) out.push(pkg);
	}
	return out;
}

/** Every package in an rpmdb.sqlite (with its write-ahead log when the image carries one). */
export function rpmSqlitePackages(database: Buffer, wal: Buffer | null = null): RpmPackage[] {
	const dir = mkdtempSync(join(tmpdir(), "qnsi-rpmdb-"));
	try {
		const path = join(dir, "rpmdb.sqlite");
		writeFileSync(path, database);
		if (wal) writeFileSync(`${path}-wal`, wal);
		const db = new DatabaseSync(path, { readOnly: wal === null });
		try {
			const rows = db.prepare("SELECT blob FROM Packages ORDER BY hnum").all() as {
				blob: Uint8Array;
			}[];
			return collect(rows.map((row) => Buffer.from(row.blob)));
		} finally {
			db.close();
		}
	} catch (error) {
		throw new Error(`rpmdb.sqlite could not be read: ${(error as Error).message}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const BDB_HASH_MAGIC = 0x00061561;
const PAGE_HEADER = 26;
const P_HASH_UNSORTED = 2;
const P_HASH = 13;
const H_OFFPAGE = 3;

/** Every package in a Berkeley DB hash Packages file. */
export function rpmBerkeleyPackages(file: Buffer): RpmPackage[] {
	if (file.length < 512) throw new Error("The RPM Berkeley DB is truncated");
	const little = file.readUInt32LE(12) === BDB_HASH_MAGIC;
	if (!little && file.readUInt32BE(12) !== BDB_HASH_MAGIC)
		throw new Error("Not a Berkeley DB hash database");
	const u16 = (at: number) => (little ? file.readUInt16LE(at) : file.readUInt16BE(at));
	const u32 = (at: number) => (little ? file.readUInt32LE(at) : file.readUInt32BE(at));
	const pageSize = u32(20);
	if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) {
		throw new Error("The RPM Berkeley DB has an invalid page size");
	}
	if (file[24] !== 0) throw new Error("The RPM Berkeley DB is encrypted");
	const pages = Math.floor(file.length / pageSize);
	const blobs: Buffer[] = [];
	const overflow = (first: number, length: number): Buffer => {
		const parts: Buffer[] = [];
		let page = first;
		let seen = 0;
		while (page !== 0 && seen <= pages) {
			if (page >= pages) throw new Error("The RPM Berkeley DB points outside the file");
			const base = page * pageSize;
			parts.push(file.subarray(base + PAGE_HEADER, base + PAGE_HEADER + u16(base + 22)));
			page = u32(base + 16);
			seen++;
		}
		const value = Buffer.concat(parts);
		if (value.length < length) throw new Error("An RPM Berkeley DB overflow chain is truncated");
		return value.subarray(0, length);
	};
	for (let page = 1; page < pages; page++) {
		const base = page * pageSize;
		const type = file[base + 25];
		if (type !== P_HASH && type !== P_HASH_UNSORTED) continue;
		const entries = u16(base + 20);
		// Entries alternate key, value; only values are package headers.
		for (let i = 1; i < entries; i += 2) {
			const at = base + u16(base + PAGE_HEADER + i * 2);
			if (file[at] !== H_OFFPAGE) continue;
			blobs.push(overflow(u32(at + 4), u32(at + 8)));
		}
	}
	return collect(blobs);
}
