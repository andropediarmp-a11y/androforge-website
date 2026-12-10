import type { ReactNode } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { database, HttpError } from "@/lib/backend";
import { currentTeam } from "@/lib/round-backend";

export default async function DashboardLayout({children}:{children:ReactNode}) {
  const cookie=(await headers()).get("cookie") ?? "";
  if(!cookie.includes("andropedia_team_session=")) redirect("/login");
  try {
    await currentTeam(database(),new Request("http://localhost",{headers:{cookie}}));
  } catch(error) {
    if(error instanceof HttpError && error.status===401)redirect("/login");
    throw error;
  }
  return children;
}
