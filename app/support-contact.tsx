import { andropediaSupportEmail } from "@/lib/round-workflow";
import styles from "./support-contact.module.css";

const supportCrew = [
  { name: "Nancy. S", firstName: "Nancy", number: "63811 68403", image: "nancy.webp", width: 407 },
  { name: "Sriram", firstName: "Sriram", number: "87905 36979", image: "sriram.webp", width: 397 },
];
const role = "Registration Support Crew";
const subject = encodeURIComponent("ANDROFORGE '27 - Registration Query");

function SupportCharacterCard({ member }: { member: (typeof supportCrew)[number] }) {
  const callLabel = `Call ${member.firstName}`;
  return <li className={styles.card}>
    <img className={styles.character} src={`/support/${member.image}`} width={member.width} height={480}
      alt="" loading="lazy" decoding="async" />
    <div className={styles.details}>
      <h3>{member.name}</h3>
      <p>{role}</p>
      <a className={styles.phone} href={`tel:+91${member.number.replaceAll(" ", "")}`}
        aria-label={`${callLabel} at ${member.number}`} title={callLabel}>
        <span className={styles.phoneIcon} aria-hidden="true">☎</span>
        <span>{member.number}</span>
      </a>
    </div>
  </li>;
}

export function SupportContact() {
  return <section id="support" className={styles.section} aria-labelledby="support-heading">
    <div className={styles.outpost}>
      <div className={styles.banner} aria-hidden="true"><span>ANDROFORGE<br />’27</span></div>
      <img className={`${styles.lantern} ${styles.leftLantern}`} src="/about-plaque/lantern-left.webp"
        alt="" width={67} height={151} loading="lazy" decoding="async" />
      <img className={`${styles.lantern} ${styles.rightLantern}`} src="/about-plaque/lantern-right.webp"
        alt="" width={69} height={151} loading="lazy" decoding="async" />
      <header className={styles.heading}>
        <h2 id="support-heading">Support &amp; Contact</h2>
        <p>Need help, adventurer? Our registration support crew is here for you.</p>
      </header>
      <ul className={styles.crew} role="list">
        {supportCrew.map(member => <SupportCharacterCard key={member.image} member={member} />)}
      </ul>
      <a className={styles.email} href={`mailto:${andropediaSupportEmail}?subject=${subject}`} title="Send us an email">
        <span className={styles.envelope} aria-hidden="true" />
        <span><strong>Official Andropedia Email</strong><span className={styles.address}>{andropediaSupportEmail}</span></span>
      </a>
      <p className={styles.closing}>Available for registration queries and participant support.</p>
    </div>
  </section>;
}
