import { notFound, redirect } from "next/navigation";
import RoundPortal from "../../status/round-portal";

export default async function TeamSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (section === "login") redirect("/login");
  if (section !== "team" && section !== "payment" && section !== "submission") notFound();
  return <RoundPortal view={section} />;
}
