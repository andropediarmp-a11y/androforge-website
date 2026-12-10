

import { type ReactNode } from "react";
import { TrackRealms } from "./track-realms";

export function ApplicantJourney({ problems, children }: {
  problems: Partial<Record<string,string>>; children:ReactNode;
}) {
  return <>
    <section className="section" id="tracks" aria-label="Hackathon tracks">
      <div id="problem-statements"><TrackRealms problems={problems} /></div>
    </section>
    {children}

  </>;
}
