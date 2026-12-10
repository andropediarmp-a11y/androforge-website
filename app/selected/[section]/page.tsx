import { notFound } from "next/navigation";
import RoundPortal from "../../status/round-portal";

export default async function TeamSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (section !== "team" && section !== "payment" && section !== "submission" && section !== "login") notFound();
  return <RoundPortal view={section} />;
}
