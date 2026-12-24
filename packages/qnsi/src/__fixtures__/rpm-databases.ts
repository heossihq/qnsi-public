/** RPM database builders for tests: header blobs, rpmdb.sqlite files and Berkeley DB hash files. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Field = [tag: number, type: number, value: string | number];

/** An RPM header blob: index count, data length, 16-byte entries, data store. */
export function rpmHeader(fields: Field[]): Buffer {
	const data: Buffer[] = [];
	const entries: Buffer[] = [];
	let offset = 0;
	for (const [tag, type, value] of fields) {
		const bytes = typeof value === "string" ? Buffer.from(`${value}\0`) : Buffer.alloc(4);
		if (typeof value === "number") bytes.writeUInt32BE(value);
		const entry = Buffer.alloc(16);
		entry.writeUInt32BE(tag, 0);
		entry.writeUInt32BE(type, 4);
		entry.writeUInt32BE(offset, 8);
		entry.writeUInt32BE(1, 12);
		entries.push(entry);
		data.push(bytes);
		offset += bytes.length;
	}
	const head = Buffer.alloc(8);
	head.writeUInt32BE(fields.length, 0);
	head.writeUInt32BE(offset, 4);
	return Buffer.concat([head, ...entries, ...data]);
}

export const rpmPackage = (
	name: string,
	version = "3.5.1",
	release = "1.el9",
	extra: Field[] = [],
) => rpmHeader([[1000, 6, name], [1001, 6, version], [1002, 6, release], ...extra]);

export const PAGE = 512;

/** A little- or big-endian Berkeley DB hash file whose values are overflow chains. */
export function rpmBerkeleyDatabase(blobs: Buffer[], little = true, chunk = 300): Buffer {
	const pages: Buffer[] = [Buffer.alloc(PAGE)];
	const meta = pages[0] as Buffer;
	const w32 = (b: Buffer, at: number, v: number) =>
		little ? b.writeUInt32LE(v, at) : b.writeUInt32BE(v, at);
	const w16 = (b: Buffer, at: number, v: number) =>
		little ? b.writeUInt16LE(v, at) : b.writeUInt16BE(v, at);
	w32(meta, 12, 0x00061561);
	w32(meta, 20, PAGE);
	const hash = Buffer.alloc(PAGE);
	pages.push(hash);
	hash[25] = 13;
	const items: Buffer[] = [];
	for (const blob of blobs) {
		const first = pages.length;
		for (let at = 0; at < blob.length; at += chunk) {
			const page = Buffer.alloc(PAGE);
			const part = blob.subarray(at, at + chunk);
			page[25] = 7;
			w16(page, 22, part.length);
			w32(page, 16, at + chunk < blob.length ? pages.length + 1 : 0);
			part.copy(page, 26);
			pages.push(page);
		}
		const key = Buffer.from([1, 0, 0, 0, 1, 0, 0, 0]);
		const value = Buffer.alloc(12);
		value[0] = 3;
		w32(value, 4, first);
		w32(value, 8, blob.length);
		items.push(key, value);
	}
	// A small key/value pair stored on the page itself (H_KEYDATA), which holds no header.
	items.push(Buffer.from([1, 9]), Buffer.from([1, 8]));
	w16(hash, 20, items.length);
	let end = PAGE;
	items.forEach((item, index) => {
		end -= item.length;
		item.copy(hash, end);
		w16(hash, 26 + index * 2, end);
	});
	return Buffer.concat(pages);
}

export function rpmSqliteDatabase(
	blobs: Buffer[],
	wal = false,
): { db: Buffer; wal: Buffer | null } {
	const dir = mkdtempSync(join(tmpdir(), "qnsi-rpm-test-"));
	try {
		const path = join(dir, "rpmdb.sqlite");
		const db = new DatabaseSync(path);
		if (wal) db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
		db.exec("CREATE TABLE Packages (hnum INTEGER PRIMARY KEY AUTOINCREMENT, blob BLOB NOT NULL)");
		const insert = db.prepare("INSERT INTO Packages (blob) VALUES (?)");
		for (const blob of blobs) insert.run(blob);
		const bytes = { db: readFileSync(path), wal: wal ? readFileSync(`${path}-wal`) : null };
		db.close();
		return bytes;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
