import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { database, HttpError } from "./backend";
import { currentTeam, getRoundStatus } from "./round-backend";

const sections = ["team", "round-one", "payment", "submission", "announcements", "results", "pass"] as const;
type DashboardSection = typeof sections[number];
export type DashboardDestination = "/dashboard" | `/dashboard/${DashboardSection}`;

export function dashboardSection(value: unknown) {
  return sections.find(section => section === value);
}

export async function readTeamSession() {
  const cookie = (await headers()).get("cookie") ?? "";
  if (!cookie.includes("andropedia_team_session=")) return null;
  try {
    const db = database();
    const team = await currentTeam(db, new Request("http://localhost", { headers: { cookie } }));
    return { db, team };
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return null;
    throw error;
  }
}

export async function requireDashboardStatus(section?: DashboardSection) {
  const session = await readTeamSession();
  if (!session) redirect(section ? "/login?next=" + section : "/login");
  try {
    return await getRoundStatus(session.db, session.team);
  } catch {
    console.error("Could not load initial team dashboard");
    // The portal can retry through its status endpoint if the initial load fails.
    return undefined;
  }
}
