import { notFound } from "next/navigation";
import { dashboardSection, requireDashboardStatus } from "@/lib/team-dashboard";
import RoundPortal from "../../status/round-portal";
export default async function DashboardSection({params}:{params:Promise<{section:string}>}) {
  const section = dashboardSection((await params).section);
  if (!section) notFound();
  const team = await requireDashboardStatus(section);
  if(section==="pass") return <RoundPortal attendance initialTeam={team} />;
  return <RoundPortal view={section} initialTeam={team} />;
}
