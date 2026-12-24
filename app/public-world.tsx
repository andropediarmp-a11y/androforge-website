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
import prizeStyles from "./prizes.module.css";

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
    <section className="shell section" id="prizes" aria-labelledby="prizes-heading">
      <article className="panel stack treasure">
        <h2 id="prizes-heading">Cash Prize Pool</h2>
        <p className="prize-pool-amount"><strong aria-label="50,000 rupees">₹50,000</strong></p>
        <p>AndroForge ’27 rewards innovation, technical excellence, and outstanding problem-solving.</p>
        {content.judging && <><h3>Judging criteria</h3><p className="policy-text">{content.judging}</p></>}
      </article>
      <div className={prizeStyles.benefits}>
        <h3>Technology Benefits · Powered by OSEN</h3>
        <p>These software benefits are separate from the cash prize pool.</p>
        <div className={prizeStyles.providers}>
          <article className={`panel stack ${prizeStyles.provider}`}>
            <h4>ElevenLabs</h4>
            <dl className={prizeStyles.awards}>
              <div><dt>ElevenLabs Special Award Winner</dt><dd>3 months of ElevenLabs Scale with 1.8 million credits per month per team member.</dd></div>
              <div><dt>Overall Winners</dt><dd>3 months of ElevenLabs Pro with 600,000 credits per month per team member.</dd></div>
              <div><dt>Eligible Participants</dt><dd>1 month of ElevenLabs Creator with 131,000 credits per eligible individual participant.</dd></div>
            </dl>
          </article>
          <article className={`panel stack ${prizeStyles.provider}`}>
            <h4>SSOJet</h4>
            <p>A sponsored special award for innovative applications built using SSOJet’s authentication infrastructure.</p>
            <p><strong>Up to $14,220 in annual license value</strong></p>
            <p>Prizes are awarded as SSOJet Business licenses, valued at $948 per year each.</p>
          </article>
        </div>
      </div>
    </section>
    <QuestCodex {...codex} />
    <section className="shell section" id="sponsors" aria-labelledby="sponsors-heading">
      <h2 id="sponsors-heading">Our sponsors</h2>
      <ul className={sponsorStyles.display} role="list">
        <li className={`${sponsorStyles.frame} ${sponsorStyles.featured} ${sponsorStyles.prime}`}>
          <div className={sponsorStyles.inset}>
            <img src="/sponsors/osen.webp" alt="Osen" width={704} height={264} loading="lazy" decoding="async" />
          </div>
          <p>Prime Sponsor</p>
        </li>
        <li className={`${sponsorStyles.frame} ${sponsorStyles.featured}`}>
          <div className={sponsorStyles.inset}>
            <img src="/sponsors/craftora.jpeg" alt="Craftora" width={866} height={288} loading="lazy" decoding="async" />
          </div>
          <p>Event Hosting Sponsor</p>
        </li>
        <li className={sponsorStyles.frame}>
          <div className={sponsorStyles.inset}>
            <img src="/sponsors/n8n.svg" alt="n8n" width={480} height={96} loading="lazy" decoding="async" />
          </div>
        </li>
        <li className={sponsorStyles.frame}>
          <div className={sponsorStyles.inset}>
            <img src="/sponsors/elevenlabs.svg" alt="ElevenLabs" width={694} height={90} loading="lazy" decoding="async" />
          </div>
        </li>
        <li className={sponsorStyles.frame}>
          <div className={`${sponsorStyles.inset} ${sponsorStyles.light}`}>
            <img src="/sponsors/ssojet.svg" alt="SSOJet" width={126} height={35} loading="lazy" decoding="async" />
          </div>
        </li>
      </ul>
      {content.sponsors && !/\b(?:craftora|n8n)\b/i.test(content.sponsors) && <p className="panel policy-text">{content.sponsors}</p>}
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
