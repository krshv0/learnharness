import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { MAX_UPLOAD_BYTES, safeUploadName, saveUpload, UploadError } from "../src/server/uploads.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lh-uploads-"));

describe("safeUploadName", () => {
	it("keeps ordinary names and drops directories and reserved characters", () => {
		assert.equal(safeUploadName("lecture 3.pdf"), "lecture 3.pdf");
		assert.equal(safeUploadName("../../etc/passwd"), "passwd");
		assert.equal(safeUploadName("C:\\Users\\me\\notes.md"), "notes.md");
		assert.equal(safeUploadName('a<b>:c"d|e?f*.txt'), "a_b__c_d_e_f_.txt");
		assert.equal(safeUploadName(".hidden"), "hidden");
		assert.equal(safeUploadName(""), "file");
	});
	it("bounds long names but keeps the extension", () => {
		const name = safeUploadName(`${"x".repeat(300)}.jpeg`);
		assert.equal(name.length, 120);
		assert.ok(name.endsWith(".jpeg"));
	});
});

describe("saveUpload", () => {
	it("writes under uploads/YYYY-MM/<random>/ keeping the file name, and returns the path", async () => {
		const root = tmp();
		const saved = await saveUpload(new File(["hello"], "notes.md"), root, new Date("2026-12-18T05:00:00Z"));
		assert.equal(path.dirname(path.dirname(saved.path)), path.join(root, "2026-12"));
		assert.match(path.basename(path.dirname(saved.path)), /^[0-9a-f]{8}$/);
		assert.equal(path.basename(saved.path), "notes.md");
		assert.equal(fs.readFileSync(saved.path, "utf8"), "hello");
		assert.deepEqual({ name: saved.name, size: saved.size }, { name: "notes.md", size: 5 });
	});
	it("never overwrites: two uploads of one name are two files", async () => {
		const root = tmp();
		const a = await saveUpload(new File(["1"], "same.txt"), root);
		const b = await saveUpload(new File(["2"], "same.txt"), root);
		assert.notEqual(a.path, b.path);
	});
	it("refuses empty and oversized files", async () => {
		const root = tmp();
		await assert.rejects(saveUpload(new File([], "empty.txt"), root), (e) => e instanceof UploadError && e.status === 400);
		const big = new File(["x"], "big.bin");
		Object.defineProperty(big, "size", { value: MAX_UPLOAD_BYTES + 1 });
		await assert.rejects(saveUpload(big, root), (e) => e instanceof UploadError && e.status === 413);
	});
});
