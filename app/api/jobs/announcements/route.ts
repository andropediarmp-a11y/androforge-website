import { z } from "zod";
import { checkJobSecret, database, env, HttpError } from "@/lib/backend";

export const runtime = "nodejs";

const deliveries = z.array(z.object({
  id: z.uuid(), lease: z.uuid(), recipient: z.string(), title: z.string(), body: z.string(),
}));
type Delivery = z.infer<typeof deliveries>[number];

async function deliver(message: Delivery, settings: { key: string; sender: { email: string; name: string } }) {
  let problem: string;
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": settings.key, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        sender: settings.sender, replyTo: settings.sender,
        subject: message.title, textContent: message.body,
        messageVersions: [{ to: [{ email: message.recipient }] }],
        headers: { idempotencyKey: message.id },
      }),
    });
    if (response.ok) return { state: "accepted", problem: null };
    const rejected = await response.json().catch(() => null);
    if (rejected?.code === "duplicate_parameter" && /idempotency/i.test(String(rejected.message))) {
      return { state: "accepted", problem: null };
    }
    problem = "Email provider returned HTTP " + response.status;
    if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
      return { state: "failed", problem };
    }
  } catch {
    problem = "Email provider response unavailable";
  }
  return { state: "retry", problem };
}

export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    checkJobSecret(request);
    const db = database();
    const published = await db.rpc("publish_due_announcements");
    if (published.error) throw published.error;
    const settings = {
      key: env("BREVO_API_KEY"),
      sender: { email: z.email().parse(env("EMAIL_FROM")), name: process.env.EMAIL_FROM_NAME?.trim() || env("EVENT_NAME") },
    };
    const batch = await db.rpc("claim_announcement_emails");
    if (batch.error) throw batch.error;
    const outcomes = await Promise.allSettled(deliveries.parse(batch.data ?? []).map(async message => {
      const { state, problem } = await deliver(message, settings);
      const { data, error } = await db.rpc("finish_announcement_email", {
        delivery_id: message.id, delivery_lease: message.lease, outcome: state, detail: problem,
      });
      if (error || !data) throw error ?? new Error("Announcement email lease expired");
      return state;
    }));
    if (outcomes.some(outcome => outcome.status === "rejected")) throw new Error("Could not record announcement delivery");
    return Response.json({ published: published.data, processed: outcomes.length }, { headers });
  } catch (failure) {
    if (failure instanceof HttpError) return Response.json({ error: failure.message }, { status: failure.status, headers });
    console.error("Announcement email worker failed");
    return Response.json({ error: "Announcement email job failed." }, { status: 500, headers });
  }
}
