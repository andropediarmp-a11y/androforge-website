import { browserSupabase } from "./browser-supabase";
import { maxProofBytes, proofBucket, proofTypes } from "./workflow";

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch("/api/" + path, init);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    const field = body?.fields?.[0];
    const detail = field ? field.path.join(".") + ": " + field.message : undefined;
    throw new Error(detail ?? body?.error ?? String(body?.result ?? "Request failed").replaceAll("_", " "));
  }
  return body as T;
}

export function json(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function paymentDetails(form: FormData) {
  return {
    reference: form.get("reference"),
    paidAt: String(form.get("paidAt")) + ":00+05:30",
    bankName: String(form.get("bankName") ?? "").trim() || undefined,
    amountPaise: Math.round(Number(form.get("amount")) * 100),
  };
}

export async function uploadProof(file: FormDataEntryValue | null, captcha: FormDataEntryValue | null, token?: string) {
  if (!(file instanceof File) || !file.size || file.size > maxProofBytes ||
      !proofTypes.some((type) => type === file.type)) {
    throw new Error("Choose a PNG, JPEG or WebP screenshot up to 5 MB");
  }
  const client = browserSupabase();
  const { uploadId, uploadPath, uploadToken } = await api<{ uploadId: string; uploadPath: string; uploadToken: string }>(
    "registration/upload", json({ token, captcha: typeof captcha === "string" ? captcha : undefined }),
  );
  const { error } = await client.storage.from(proofBucket).uploadToSignedUrl(uploadPath, uploadToken, file);
  if (error) throw new Error("The screenshot could not be uploaded. Try again.");
  return uploadId;
}

export function rupees(paise: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
}

export function istDate(value: string | number) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Request failed";
}

export type AttendanceRow = { checked_in_at: string };
export type RosterMember = {
  id: string; position: number; name: string; attendance: AttendanceRow | AttendanceRow[] | null;
};
export type TeamRoster = {
  id: string; reference_id: string; name: string; track: string | null; participants: RosterMember[];
  payment_status: "not_due" | "pending" | "approved" | "needs_correction";
};
export const paymentLabels = {
  not_due: "No payment submitted", pending: "Awaiting review", approved: "Verified", needs_correction: "Correction requested",
};

export function attendanceTime(value: AttendanceRow | AttendanceRow[] | null | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.checked_in_at;
}
