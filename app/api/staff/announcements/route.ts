import { z } from "zod";
import { database, HttpError, readJson, staff } from "@/lib/backend";
import type { AnnouncementHistory } from "@/lib/announcements";

export const runtime = "nodejs";

const pageSize = 25;
const command = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"), id: z.uuid(), revision: z.number().int().positive().nullable(),
    title: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(6000),
    audience: z.enum(["registered", "verified", "judges", "organizers"]),
    important: z.boolean(),
    mode: z.enum(["draft", "schedule", "publish"]), schedule: z.iso.datetime().nullable(),
  }),
  z.object({ action: z.literal("delete"), id: z.uuid(), revision: z.number().int().positive() }),
]);

async function handle(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const db = database();
    const { id: actor } = await staff(db, request, ["admin"]);
    if (request.method === "GET") {
      const page = z.coerce.number().int().min(0).max(100_000)
        .parse(new URL(request.url).searchParams.get("page") ?? 0);
      const { data, error } = await db.rpc("list_staff_announcements", { page_offset: page * pageSize });
      if (error) throw error;
      const items = data ?? [];
      const history: AnnouncementHistory = { items: items.slice(0, pageSize), hasMore: items.length > pageSize };
      return Response.json(history, { headers });
    }

    const input = command.parse(await readJson(request));
    if (input.action === "delete") {
      const { data, error } = await db.from("announcements").delete().eq("id", input.id)
        .eq("revision", input.revision).is("published_at", null).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new HttpError(409, "This announcement changed or was published. Refresh history.");
    } else {
      if (input.mode === "schedule" && (!input.schedule || Date.parse(input.schedule) <= Date.now())) {
        throw new HttpError(400, "Choose a future date and time in IST.");
      }
      const values = {
        title: input.title, body: input.body, audience: input.audience, important: input.important, updated_by: actor,
        updated_at: new Date().toISOString(),
        scheduled_at: input.mode === "draft" ? null : input.mode === "publish" ? new Date().toISOString() : input.schedule,
      };
      if (input.revision === null) {
        const { error } = await db.from("announcements").insert({ ...values, id: input.id, created_by: actor });
        if (error?.code === "23505") throw new HttpError(409, "This announcement already exists. Refresh history.");
        if (error) throw error;
      } else {
        const { data, error } = await db.from("announcements").update({ ...values, revision: input.revision + 1 })
          .eq("id", input.id).eq("revision", input.revision).is("published_at", null).select("id").maybeSingle();
        if (error) throw error;
        if (!data) throw new HttpError(409, "This announcement changed or was published. Refresh history.");
      }
    }
    return Response.json({ saved: true }, { headers });
  } catch (failure) {
    if (failure instanceof HttpError) return Response.json({ error: failure.message }, { status: failure.status, headers });
    if (failure instanceof z.ZodError) return Response.json({ error: "Invalid announcement." }, { status: 400, headers });
    console.error("Announcement management request failed");
    return Response.json({ error: "The announcement request failed." }, { status: 500, headers });
  }
}

export { handle as GET, handle as POST };
