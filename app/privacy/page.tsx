import Link from "next/link";
import { andropediaSupportEmail } from "@/lib/round-workflow";
import { EventNav } from "../event-nav";

export const metadata = { title: "Privacy notice | ANDROFORGE ’27" };

export default function PrivacyPage() {
  return <><EventNav /><main className="scene">
    <article className="shell section panel stack">
      <h1>ANDROFORGE ’27 privacy notice</h1>
      <p>Andropedia at SRM Ramapuram uses your team’s information to run ANDROFORGE ’27.</p>
      <h2>What we collect and how we use it</h2>
      <ul>
        <li>Participant names, email addresses, phone numbers, registration numbers or student IDs, departments, years of study, and the team’s shared university to check eligibility, register teams, and coordinate the event.</li>
        <li>Team names, selected tracks, and submitted project links to evaluate entries and publish each team’s status in its dashboard.</li>
        <li>For invited teams, payment details and receipt screenshots to verify payments, and participant check-in records to manage venue entry.</li>
      </ul>
      <h2>Who handles your information</h2>
      <p>Supabase stores registration and event records. Google Gmail delivers event emails. Cloudflare Turnstile helps prevent automated registrations.
        Authorized organizers can download registration details for event operations. Assigned evaluators can access the submissions they review.</p>
      <h2>Website analytics</h2>
      <p>We use Vercel Web Analytics to count visits to the homepage, registration form, and privacy notice. It uses no analytics cookies. We exclude URL query parameters, registration confirmations, login pages, and team and staff dashboards from page-view tracking.</p>
      <h2>Help and privacy requests</h2>
      <p>Email <a href={`mailto:${andropediaSupportEmail}`}>{andropediaSupportEmail}</a> for support or to request access, correction, deletion, or withdrawal of consent.
        If you have a team reference ID, include it so the organizers can find your registration.</p>
      <Link href="/register">Return to registration</Link>
    </article>
  </main></>;
}
