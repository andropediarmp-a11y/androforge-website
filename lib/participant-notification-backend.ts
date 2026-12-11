import { z } from "zod";
import { HttpError, readJson, type Database } from "./backend";
import { currentTeam } from "./round-backend";
import type { ParticipantNotificationPage } from "./participant-notifications";

const pageSize = 20;
const notificationAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("read-all") }),
  z.strictObject({ action: z.literal("set-read"), id: z.string().min(1).max(100), read: z.boolean() }),
]);

export async function handleParticipantNotifications(db: Database, request: Request, action: string) {
  if (action !== "round/notifications" || !["GET", "POST"].includes(request.method)) return null;
  const team = await currentTeam(db, request);
  if (request.method === "POST") {
    const input = notificationAction.parse(await readJson(request));
    if (input.action === "read-all") {
      const { error } = await db.rpc("mark_participant_notifications_read", { p_team: team.id });
      if (error) throw error;
    } else {
      const { data, error } = await db.rpc("set_participant_notification_read", {
        p_team: team.id, p_id: input.id, p_read: input.read,
      });
      if (error) throw error;
      if (!data) throw new HttpError(404, "This notification is no longer available.");
    }
    return Response.json({ saved: true });
  }

  const params = new URL(request.url).searchParams;
  const page = z.coerce.number().int().min(0).max(100_000).parse(params.get("page") ?? 0);
  const { data, error } = await db.rpc("list_participant_notifications", {
    p_team: team.id, p_offset: page * pageSize, p_unread_only: params.get("unread") === "1",
    p_limit: params.get("summary") === "1" ? 0 : pageSize + 1,
  });
  if (error) throw error;
  const result = data as Pick<ParticipantNotificationPage, "items" | "unread">;
  const response: ParticipantNotificationPage = {
    items: result.items.slice(0, pageSize),
    unread: result.unread,
    hasMore: result.items.length > pageSize,
  };
  return Response.json(response);
}
