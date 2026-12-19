import { redirect } from "next/navigation";
import { dashboardSection, readTeamSession } from "@/lib/team-dashboard";
import RoundPortal from "../status/round-portal";

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  const section = dashboardSection(next);
  const destination = section ? `/dashboard/${section}` as const : "/dashboard";
  if (await readTeamSession()) redirect(destination);
  return <RoundPortal view="login" loginDestination={destination} />;
}
