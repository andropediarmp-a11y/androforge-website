import { notFound } from "next/navigation";
import RoundPortal from "../../status/round-portal";
export default async function DashboardSection({params}:{params:Promise<{section:string}>}) {
  const {section}=await params;
  if(section==="pass") return <RoundPortal attendance />;
  if(section!=="team" && section!=="round-one" && section!=="payment" && section!=="submission" && section!=="announcements" && section!=="results") notFound();
  return <RoundPortal view={section} />;
}
