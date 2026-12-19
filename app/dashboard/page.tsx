import { requireDashboardStatus } from "@/lib/team-dashboard";
import RoundPortal from "../status/round-portal";

export default async function DashboardPage() {
  return <RoundPortal initialTeam={await requireDashboardStatus()} />;
}
