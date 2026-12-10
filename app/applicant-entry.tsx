"use client";

import Link from "next/link";
import { useEffect } from "react";

export function ApplicantEntry({ section }: { section: string }) {
  useEffect(() => {
    location.replace("/" + location.search + (location.hash || "#" + section));
  }, [section]);
  return <Link href={"/#" + section}>Open the applicant page</Link>;
}
