import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { PATHS } from "../../config.ts";

/** One browser attachment: file bytes only (multipart metadata is extra). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_UPLOAD_BODY_BYTES = 26 * 1024 * 1024;

export class UploadError extends Error {
	constructor(message: string, readonly status: number) { super(message); }
}

export interface SavedUpload {
	/** Absolute server path, attached to drafts exactly like a local file. */
	path: string;
	name: string;
	size: number;
}

/** A filesystem-safe basename that keeps the original name recognisable:
 * no directories, separators, control or reserved characters; bounded length;
 * the extension survives truncation. */
export function safeUploadName(original: string): string {
	const base = original.split(/[\\/]/).pop() ?? "";
	const cleaned = base
		.normalize("NFC")
		.replace(/[\x00-\x1f\x7f<>:"|?*]/g, "_")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+/, "");
	const name = cleaned || "file";
	if (name.length <= 120) return name;
	const ext = path.extname(name).slice(0, 16);
	return `${name.slice(0, 120 - ext.length)}${ext}`;
}

/** Saves under <data>/uploads/YYYY-MM/<random>/<name>, so the attachment
 *  chip shows the original file name. Never overwrites. */
export async function saveUpload(file: File, root: string = PATHS.uploads, now: Date = new Date()): Promise<SavedUpload> {
	if (file.size === 0) throw new UploadError("The file is empty.", 400);
	if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("Files can be at most 25 MB.", 413);
	const name = safeUploadName(file.name);
	const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
	const directory = path.join(/* turbopackIgnore: true */ root, month, randomBytes(4).toString("hex"));
	await fs.mkdir(directory, { recursive: true });
	const target = path.join(/* turbopackIgnore: true */ directory, name);
	const bytes = new Uint8Array(await file.arrayBuffer());
	await fs.writeFile(target, bytes, { flag: "wx" });
	return { path: target, name: file.name || name, size: bytes.byteLength };
}
