/** Browser attachments: without the desktop app's path bridge, a picked
 * file is uploaded to the LearnHarness server (POST /api/uploads) and the
 * returned server path is attached like a local one. */

export interface UploadOutcome {
	paths: string[];
	failures: { name: string; error: string }[];
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function uploadAttachment(file: File, fetchImpl: Fetch = fetch, signal?: AbortSignal): Promise<string> {
	const body = new FormData();
	body.append("file", file, file.name);
	const res = await fetchImpl("/api/uploads", { method: "POST", body, signal });
	const data = await res.json().catch(() => ({})) as { path?: unknown; error?: unknown };
	if (!res.ok || typeof data.path !== "string") {
		throw new Error(typeof data.error === "string" ? data.error : `Upload failed (${res.status}).`);
	}
	return data.path;
}

/** Uploads one at a time, keeping successful paths in picking order. */
export async function uploadAttachments(
	files: readonly File[],
	onProgress: (done: number, total: number) => void = () => {},
	fetchImpl: Fetch = fetch,
	signal?: AbortSignal,
): Promise<UploadOutcome> {
	const paths: string[] = [];
	const failures: UploadOutcome["failures"] = [];
	for (const [index, file] of files.entries()) {
		onProgress(index, files.length);
		try {
			paths.push(await uploadAttachment(file, fetchImpl, signal));
		} catch (error) {
			if (signal?.aborted) throw error;
			failures.push({ name: file.name, error: error instanceof Error ? error.message : String(error) });
		}
	}
	onProgress(files.length, files.length);
	return { paths, failures };
}

export function uploadFailureNotice(failures: UploadOutcome["failures"]): string {
	if (failures.length === 0) return "";
	if (failures.length === 1) return `Couldn't attach ${failures[0]!.name}: ${failures[0]!.error}`;
	return `Couldn't attach ${failures.length} files. ${failures[0]!.error}`;
}
