import { MinecraftHotbar } from "./minecraft-hotbar";
import Link from "next/link";
import { connection } from "next/server";
import { database, eventSettings } from "@/lib/backend";
import { problemsInput, screeningRubric } from "@/lib/round-workflow";
import type { EventContent } from "@/lib/workflow";
import { tracks } from "./event";
import { MinecraftRailwayTimeline } from "./minecraft-railway-timeline";

export async function publicWorld() {
  await connection();
  let content: EventContent = {};
  let problems: Partial<Record<(typeof tracks)[number], string>> = {};
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
    try {
      const db = database();
      const [site, round] = await Promise.allSettled([
        eventSettings(db), db.from("round_settings").select("problems,problems_open_at").eq("singleton",true).single(),
      ]);
      if (site.status === "fulfilled") content = site.value.content;
      if (round.status === "fulfilled" && round.value.data && Date.now() >= Date.parse(round.value.data.problems_open_at)) {
        problems = problemsInput.parse(round.value.data.problems);
      }
    } catch {
      // Keep the public landing page available before staging is provisioned.
    }
  }
  return { content, problems };
}

export function EventGuide({ content }: { content: EventContent }) {
  return <>
    <MinecraftRailwayTimeline now={Date.now()} />
    <section className="shell section" id="prizes">
      <article className="panel stack treasure"><h2>Prizes and judging</h2>
        {content.prizes ? <p className="policy-text">{content.prizes}</p> : <p>Prize details will be published here.</p>}
        {content.judging && <><h3>Judging criteria</h3><p className="policy-text">{content.judging}</p></>}
      </article>
    </section>
    <section className="shell section" id="rules"><article className="panel stack realm-rules"><h2>Eligibility and rules</h2>
        <p>Round 1 is free. Register exactly four teammates from the same university and choose one track.</p>
        <p>Up to 50 teams advance to the 24-hour, in-person hackathon. Up to 10 backup teams join the waitlist in rank order.</p>
      </article>
    </section>
    <section className="shell section stack" id="resources">
      <h2>Round 1 resources</h2>
      <p>Round 0 is the idea-screening stage called Round 1 in the team dashboard. Choose one domain and propose an original, technically feasible solution. A working prototype is optional.</p>
      <p>Submit a PDF (preferred) or PPTX with up to eight slides, including the cover. Include your team name, team ID and member names, and credit any external sources. The submission form shows the current file size limit.</p>
      <details>
        <summary>Screening rubric • 100 points</summary>
        <ul>{screeningRubric.map(([criterion, points]) => <li key={criterion}>{criterion} ({points} points)</li>)}</ul>
      </details>
      <div className="actions"><a className="button secondary" href="/resources/event-schedule.pdf" download>Download event schedule</a><span>The official PPT template is awaiting publication.</span></div>
    </section>
    <section className="shell section" id="sponsors"><h2>Our sponsors</h2>
      <p className="panel policy-text">{content.sponsors || "Sponsor announcements are pending."}</p>
      {content.judges && <div className="panel stack"><h3>Judges</h3><p className="policy-text">{content.judges}</p></div>}
      {content.mentors && <div className="panel stack"><h3>Mentors</h3><p className="policy-text">{content.mentors}</p></div>}
    </section>
    <section className="shell section faq" id="faq"><h2>Registration FAQ</h2>
      <details><summary>Who can register?</summary><p>Four students from the same university can register together for free.</p></details>
      <details><summary>How do we submit our idea?</summary><p>Upload your PDF or PPTX through the Round 1 section of your team dashboard by 9 January 2027 at 11:59 PM IST.</p></details>
      <details><summary>Where does the final take place?</summary><p>Shortlisted, payment-confirmed teams participate in person at SRM Ramapuram.</p></details>
      <details><summary>When do teams pay?</summary><p>Selected teams receive a payment invitation after Round 1 results. Sign in with your team name and private code to see your result and any payment offer.</p></details>
      <details><summary>When can I use my team QR pass?</summary><p>The leader receives a QR after uploading payment proof. It becomes valid for entry after finance verifies payment.</p></details>
      {content.logistics && <details><summary>Food and accommodation</summary><p className="policy-text">{content.logistics}</p></details>}
      {content.contact && <details><summary>Who can I contact for help?</summary><p className="policy-text">{content.contact}</p></details>}
    </section>
    <section className="shell section panel stack registration-gate" id="registration"><h2>Register your team</h2><p>Round 1 closes on 9 January 2027 at 11:59 PM IST.</p>
      <div className="actions"><Link className="button green" href="/register">Register your team</Link><Link href="/login">Team login</Link></div>
    </section>
  </>;
}

export function WorldFooter({contact}:{contact?:string}) {
  return <footer><div id="support" className="shell footer"><span>Andropedia &middot; SRM Ramapuram</span><p className="policy-text">{contact || <a href="#faq">Registration help and FAQ</a>}</p>
    <nav className="actions" aria-label="Staff access"><Link href="/admin">Staff sign-in</Link><Link href="/judge">Judge sign-in</Link></nav>
  </div><MinecraftHotbar /></footer>;
}
