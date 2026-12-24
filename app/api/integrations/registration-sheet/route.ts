import { createHash, timingSafeEqual } from "node:crypto";
import { database } from "@/lib/backend";
import { currentTrackName } from "@/lib/workflow";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const registrationDate = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

export async function GET(request: Request) {
  const hash = process.env.REGISTRATION_SHEET_SYNC_SHA256?.trim() ?? "";
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || !/^[a-f0-9]{64}$/i.test(hash) ||
      !timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(hash, "hex"))) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  try {
    const db = database();
    const pageSize = 250;
    const rows: string[][] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from("teams")
        .select("reference_id,name,college,captain_email,track,created_at,participants(name,college,email,phone,academic_year,department)")
        .eq("participants.position", 1)
        .order("created_at").order("id").range(offset, offset + pageSize - 1);
      if (error) throw error;
      for (const team of data) {
        const leader = team.participants[0];
        rows.push([
          team.reference_id ?? "", team.name, leader?.name ?? "", leader?.college ?? team.college ?? "",
          leader?.email ?? team.captain_email ?? "", leader?.phone ?? "", leader?.academic_year ?? "",
          team.track ? currentTrackName(team.track) : "", leader?.department ?? "",
          registrationDate.format(new Date(team.created_at)),
        ]);
      }
      if (data.length < pageSize) break;
    }
    return Response.json({
      columns: [
        "Team ID", "Team name", "Team leader name", "University", "Email",
        "Phone number", "Year of study", "Domain", "Team leader department", "Registration date (IST)",
      ],
      rows,
    }, { headers });
  } catch {
    return Response.json({ error: "Registration data is temporarily unavailable" }, { status: 503, headers });
  }
}
