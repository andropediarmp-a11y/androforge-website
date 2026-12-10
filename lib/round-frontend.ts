import { browserSupabase } from "./browser-supabase";
import { api, json } from "./frontend";
import { presentationTypes, projectBucket } from "./round-workflow";

export async function uploadPresentation(form: FormData, stage: "round_one" | "final", maxBytes: number, registration = false) {
  const file = form.get("presentation");
  if (!(file instanceof File) || !file.name) return undefined;
  const extension = file.name.toLowerCase().split(".").at(-1);
  if (file.size < 22 || file.size > maxBytes || (extension !== "pdf" && extension !== "pptx")) {
    throw new Error("Choose a PPTX or PDF within the file size limit");
  }
  const { uploadId, uploadToken } = await api<{uploadId:string;uploadToken:string}>("round/presentation-upload",
    json({ stage, registration, captcha:form.get("cf-turnstile-response") || undefined }));
  const validatedType = new File([file], file.name, {type:presentationTypes[extension]});
  const result = await browserSupabase().storage.from(projectBucket).uploadToSignedUrl("incoming/" + uploadId, uploadToken, validatedType);
  if (result.error) throw new Error("Unable to upload the presentation. Try again.");
  return uploadId;
}

export function textField(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
