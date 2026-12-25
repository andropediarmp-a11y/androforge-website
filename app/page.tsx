import Link from "next/link";
import { Suspense } from "react";
import Countdown from "./countdown";
import { CinematicHero } from "./cinematic-hero";
import { EventNav, eventDates, tracks } from "./event";
import { EventGuide, WorldFooter, publicWorld } from "./public-world";
import { ApplicantJourney } from "./applicant-journey";
import { MinecraftStonePanel } from "./minecraft-stone-panel";
import heroStyles from "./cinematic-hero.module.css";
import button from "./minecraft-button.module.css";

async function EventCountdown({ world }: { world: ReturnType<typeof publicWorld> }) {
  const { content } = await world;
  return content.startsAt ? <Countdown startsAt={content.startsAt} /> : null;
}

export default function Home() {
  const world = publicWorld();
  return <><EventNav landing /><main className="home-world">
    <CinematicHero navigation={null}>
      <p className={heroStyles.menuKicker}>Andropedia presents</p>
      <h1 className={heroStyles.menuTitle}>
        <img src="/hero-wordmark.svg" alt="AndroForge" fetchPriority="high" />
        <img className={heroStyles.menuEdition} src="/hero-edition.svg" alt="2027 Edition" />
      </h1>
      <p className={heroStyles.menuSplash}>Build. Innovate. Collaborate!</p>
      <nav className={heroStyles.menuLinks} aria-label="Hero menu">
        <Link className={`${button.button} ${button.grass}`} href="/register">Register now</Link>
        <a className={button.button} href="#tracks">Explore tracks</a>
        <a className={button.button} href="#timeline">Event timeline</a>
        <div className={heroStyles.menuShortcuts}>
          <a className={button.button} href="#sponsors">Sponsors</a><a className={button.button} href="#rules">Rules</a><a className={button.button} href="#faq">FAQ</a>
        </div>
      </nav>
      <p className={heroStyles.menuDetails}>{eventDates} &middot; SRM Ramapuram</p>
      <Suspense fallback={null}><EventCountdown world={world} /></Suspense>
    </CinematicHero>
    <div className="shell event-strip panel">
      <span><b><strong className="event-strip-number">{tracks.length}</strong></b> Hackathon tracks</span>
      <span><b>⚒ Inter-college</b> Student teams</span>
      <span><b><strong className="event-strip-number">24</strong> hours</b> In-person hackathon</span>
      <span><b>🏆 Awards</b> Judged prototypes</span>
    </div>
    <MinecraftStonePanel id="about" heading="About AndroForge">
      <p>Andropedia at SRM Ramapuram brings student teams together to build prototypes across <strong>five tracks</strong>. Online screening leads to a <strong>24-hour hackathon</strong> on campus on {eventDates}.</p>
      <p>Register a <strong>team of 2 to 4 students from one university for free</strong>, including the team leader, and choose one of the five domains. ANDROFORGE is an <strong>open-innovation hackathon</strong>. Identify a problem within your chosen domain and submit your own solution for Round 1. Up to <strong>50 teams</strong> receive payment invitations for the in-person hackathon. Payment verification confirms your seat.</p>
    </MinecraftStonePanel>
    <ApplicantJourney world={world} />
    <Suspense fallback={null}><EventGuide world={world} /></Suspense>
  </main><Suspense fallback={null}><WorldFooter world={world} /></Suspense></>;
}
