import { randomUUID } from "node:crypto";
import { HttpError, type Database } from "./backend";
import { presentationTypes, projectBucket } from "./round-workflow";
import { isPowerPoint } from "./pptx";

export async function issueProjectUpload(db: Database) {
  const uploadId = randomUUID();
  const result = await db.storage.from(projectBucket).createSignedUploadUrl("incoming/" + uploadId, { upsert: false });
  if (result.error) throw result.error;
  return { uploadId, uploadToken: result.data.token };
}

export async function storePresentation(db: Database, uploadId: string, maxBytes: number) {
  const bucket = db.storage.from(projectBucket);
  const { data, error } = await bucket.download("incoming/" + uploadId);
  if (error) throw new HttpError(400, "Upload the presentation again");
  if (data.size < 22 || data.size > maxBytes) throw new HttpError(400, "The presentation exceeds the configured size or is invalid");
  const bytes = Buffer.from(await data.arrayBuffer());
  const pdf = bytes.toString("ascii", 0, 5) === "%PDF-" && bytes.subarray(-1024).includes(Buffer.from("%%EOF"));
  if (!pdf && !isPowerPoint(bytes)) throw new HttpError(400, "Choose a valid PowerPoint (.pptx) or PDF");
  const extension = pdf ? "pdf" : "pptx";
  const objectPath = "submissions/" + randomUUID() + "." + extension;
  const result = await bucket.upload(objectPath, bytes, { contentType: presentationTypes[extension] });
  if (result.error) throw result.error;
  return { objectPath, fileName: "presentation." + extension };
}

export async function unlinkUnusedPresentation(db: Database, objectPath: string) {
  const { count, error } = await db.from("project_submissions").select("id", { count: "exact", head: true }).eq("object_path", objectPath);
  if (!error && count === 0) await db.storage.from(projectBucket).remove([objectPath]);
}

export async function signedPresentation(db: Database, path: string, fileName: string) {
  const result = await db.storage.from(projectBucket).createSignedUrl(path, 60, { download: fileName });
  if (result.error) throw result.error;
  return result.data.signedUrl;
}
