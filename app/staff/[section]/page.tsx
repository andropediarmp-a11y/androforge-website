import { notFound } from "next/navigation";
import StaffPortal from "../staff-portal";

export default async function StaffSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (section !== "registrations" && section !== "payments" && section !== "reviews" && section !== "announcements" && section !== "results") notFound();
  return <StaffPortal view={section} />;
}
