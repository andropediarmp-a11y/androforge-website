import Link from "next/link";
import Countdown from "./countdown";
import { CinematicHero } from "./cinematic-hero";
import { EventNav, eventDates, tracks } from "./event";
import { EventGuide, WorldFooter, publicWorld } from "./public-world";
import { ApplicantJourney } from "./applicant-journey";
import { MinecraftStonePanel } from "./minecraft-stone-panel";
import heroStyles from "./cinematic-hero.module.css";

export default async function Home() {
  const { content, problems } = await publicWorld();
  return <><EventNav landing /><main className="home-world">
    <CinematicHero navigation={null}>
      <p className={heroStyles.menuKicker}>Andropedia presents</p>
      <h1 className={heroStyles.menuTitle}>
        <img src="/hero-wordmark.svg" alt="AndroForge" fetchPriority="high" />
        <img className={heroStyles.menuEdition} src="/hero-edition.svg" alt="2027 Edition" />
      </h1>
      <p className={heroStyles.menuSplash}>Build. Innovate. Collaborate!</p>
      <nav className={heroStyles.menuLinks} aria-label="Hero menu">
        <Link href="/register">Register now</Link>
        <a href="#tracks">Explore tracks</a>
        <a href="#timeline">Event timeline</a>
        <div className={heroStyles.menuShortcuts}>
          <a href="#sponsors">Sponsors</a><a href="#rules">Rules</a><a href="#faq">FAQ</a>
        </div>
      </nav>
      <p className={heroStyles.menuDetails}>{eventDates} &middot; SRM Ramapuram</p>
      {content.startsAt && <Countdown startsAt={content.startsAt} />}
    </CinematicHero>
    <div className="shell event-strip panel">
      <span><b><strong className="event-strip-number">{tracks.length}</strong></b> Hackathon tracks</span>
      <span><b>⚒ Inter-college</b> Student teams</span>
      <span><b><strong className="event-strip-number">24</strong> hours</b> In-person hackathon</span>
      <span><b>🏆 Awards</b> Judged prototypes</span>
    </div>
    <MinecraftStonePanel id="about" heading="About AndroForge">
      <p>Andropedia at SRM Ramapuram brings student teams together to build prototypes across <strong>five tracks</strong>. Online screening leads to a <strong>24-hour hackathon</strong> on campus on {eventDates}.</p>
      <p>Register <strong>four students from one university for free</strong>, choose a track, and submit your Round 1 idea. Up to <strong>50 teams</strong> receive payment invitations for the in-person hackathon. Payment verification confirms your seat.</p>
    </MinecraftStonePanel>
    <ApplicantJourney problems={problems}><EventGuide content={content} /></ApplicantJourney>
  </main><WorldFooter contact={content.contact} /></>;
}
