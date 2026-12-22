import Link from "next/link";
import { connection } from "next/server";
import { publicEventSettings } from "@/lib/backend";
import { publicRoundSettings } from "@/lib/round-backend";
import { andropediaSupportEmail, criteriaInput, problemsInput, screeningRubric } from "@/lib/round-workflow";
import type { EventContent } from "@/lib/workflow";
import { tracks } from "./event";
import { MinecraftRailwayTimeline } from "./minecraft-railway-timeline";
import { QuestCodex, type CodexCriterion } from "./quest-codex";
import { SupportContact } from "./support-contact";
import { registrationFaq } from "./village-guide/faq.data";
import { VillageGuideFAQ } from "./village-guide/village-guide";
import sponsorStyles from "./sponsors.module.css";

export async function publicWorld() {
  await connection();
  let content: EventContent = {};
  let problems: Partial<Record<(typeof tracks)[number], string>> = {};
  let rubric: CodexCriterion[] = screeningRubric.map(([name, weight]) => ({ name, weight }));
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
    try {
      const [site, round] = await Promise.allSettled([
        publicEventSettings.read(), publicRoundSettings.read(),
      ]);
      if (site.status === "fulfilled") content = site.value.content;
      if (round.status === "fulfilled") {
        const settings = round.value;
        const configured = criteriaInput.safeParse(settings.organizer_rubric);
        if (configured.success) rubric = configured.data;
        if (Date.now() >= Date.parse(settings.problems_open_at)) problems = problemsInput.parse(settings.problems);
      }
    } catch {
      // Keep the public landing page available before staging is provisioned.
    }
  }
  return { content, problems, codex: { rubric } };
}

export async function EventGuide({ world }: { world: ReturnType<typeof publicWorld> }) {
  const { content, codex } = await world;
  return <>
    <MinecraftRailwayTimeline now={Date.now()} />
    <section className="shell section" id="prizes">
      <article className="panel stack treasure"><h2>Prize pool</h2>
        <p className="prize-pool-amount"><strong aria-label="50,000 rupees">₹50K</strong></p>
        <p>Plus swag kits and more.</p>
        {content.prizes && <p className="policy-text">{content.prizes}</p>}
        {content.judging && <><h3>Judging criteria</h3><p className="policy-text">{content.judging}</p></>}
      </article>
    </section>
    <QuestCodex {...codex} />
    <section className="shell section" id="sponsors" aria-labelledby="sponsors-heading">
      <h2 id="sponsors-heading">Our sponsors</h2>
      <ul className={sponsorStyles.display} role="list">
        <li className={`${sponsorStyles.frame} ${sponsorStyles.prime}`}>
          <div className={sponsorStyles.inset}>
            <img src="/sponsors/osen.webp" alt="Osen" width={704} height={264} loading="lazy" decoding="async" />
          </div>
          <p>Prime Sponsor</p>
        </li>
        <li className={sponsorStyles.frame}>
          <div className={sponsorStyles.inset}>
            <img src="/sponsors/craftora.jpeg" alt="Craftora" width={866} height={288} loading="lazy" decoding="async" />
          </div>
          <p>Event Hosting Sponsor</p>
        </li>
      </ul>
      {content.sponsors && <p className="panel policy-text">{content.sponsors}</p>}
      {content.judges && <div className="panel stack"><h3>Judges</h3><p className="policy-text">{content.judges}</p></div>}
      {content.mentors && <div className="panel stack"><h3>Mentors</h3><p className="policy-text">{content.mentors}</p></div>}
    </section>
    <VillageGuideFAQ items={registrationFaq(content)} />
    <SupportContact />
  </>;
}

export async function WorldFooter({ world }: { world: ReturnType<typeof publicWorld> }) {
  const { content: { contact } } = await world;
  return <footer><div className="shell footer"><span>Andropedia &middot; SRM Ramapuram</span>
    <p className="policy-text"><a href={`mailto:${andropediaSupportEmail}`}>{andropediaSupportEmail}</a>
      {contact && <><br />{contact}</>}</p>
    <nav className="actions" aria-label="Staff access"><Link href="/admin">Staff sign-in</Link><Link href="/judge">Judge sign-in</Link></nav>
    <Link href="/privacy">Privacy notice</Link>
  </div></footer>;
}
