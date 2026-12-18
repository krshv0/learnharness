/**
 * POST /api/uploads — one browser attachment (the phone's paperclip, or the
 * desktop browser without the app's path bridge). Multipart field "file",
 * any type, up to 25 MB. The file is kept under <data>/uploads/ and its
 * server path is returned, which the composer attaches exactly like a local
 * file path; the agent reads it with its ordinary file tools.
 */
import { MAX_UPLOAD_BODY_BYTES, saveUpload, UploadError } from "@/src/server";
import { FormBodyLimitError, readBoundedFormData } from "@/lib/bounded-form-data.ts";

export const dynamic = "force-dynamic";

const json = (body: object, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
	let form: FormData;
	try {
		form = await readBoundedFormData(request, MAX_UPLOAD_BODY_BYTES, request.signal);
	} catch (error) {
		if (error instanceof FormBodyLimitError) return json({ error: "Files can be at most 25 MB." }, 413);
		return json({ error: "The upload could not be read." }, 400);
	}
	const file = form.get("file");
	if (!(file instanceof File)) return json({ error: "No file was sent." }, 400);
	try {
		return json(await saveUpload(file), 201);
	} catch (error) {
		if (error instanceof UploadError) return json({ error: error.message }, error.status);
		console.error("[uploads] save failed:", error);
		return json({ error: "The file could not be saved." }, 500);
	}
}
