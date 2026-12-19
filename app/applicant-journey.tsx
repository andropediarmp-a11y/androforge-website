

import { Suspense } from "react";
import type { publicWorld } from "./public-world";
import { TrackRealms } from "./track-realms";

async function PublishedTrackRealms({ world }: { world: ReturnType<typeof publicWorld> }) {
  const { problems } = await world;
  return <TrackRealms problems={problems} />;
}

export function ApplicantJourney({ world }: { world: ReturnType<typeof publicWorld> }) {
  return <section className="section" id="tracks" aria-label="Hackathon tracks">
    <div id="problem-statements">
      <Suspense fallback={<p className="shell realm-loading" role="status">Loading the realms…</p>}>
        <PublishedTrackRealms world={world} />
      </Suspense>
    </div>
  </section>;
}
