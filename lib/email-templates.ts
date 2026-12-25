import { andropediaWhatsAppCommunity, roundTimeline } from "./round-workflow";

type Details = { details: [label: string, value: string][] };
type Roster = { members: string[] };
type Emphasized = { segments: TemplateStringsArray; bold: string[] };
type EmailBlock = string | Details | Roster | Emphasized;

type EmailContext = {
  name: string;
  track?: string;
  reference: string;
  leader: string | undefined;
  members: string[];
  dashboard: string;
  paymentPage: string;
  entryPassPage: string;
  teamCode: string | undefined;
  problemsOpenAt: string | undefined;
  submission: { title: string; version: number; receivedAt: string; stage: string } | undefined;
  invitation: { fee: string; deadline: string; refund: string } | undefined;
  logistics: { reporting: string; venue: string; id: string; items: string } | undefined;
  correctionNote: string | undefined;
};

const eventName = "ANDROFORGE ’27";
const eventDates = "21–22 January 2027";
const signature = "Regards,\nThe ANDROFORGE ’27 Organizing Team";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function details(...rows: Details["details"]): Details {
  return { details: rows };
}

function emphasize(segments: TemplateStringsArray, ...bold: string[]): Emphasized {
  return { segments, bold };
}

function renderBlock(block: EmailBlock): { text: string; html: string } {
  if (typeof block === "string") {
    return {
      text: block,
      html: "<p>" + escapeHtml(block).replaceAll("\n", "<br>") + "</p>",
    };
  }
  if ("members" in block) {
    return {
      text: "Registered team members\n" + block.members.map(name => "- " + name).join("\n"),
      html: "<p><strong>Registered team members</strong></p><ul>" +
        block.members.map(name => "<li>" + escapeHtml(name) + "</li>").join("") + "</ul>",
    };
  }
  if ("segments" in block) {
    return {
      text: block.segments.map((part, index) => part + (block.bold[index] ?? "")).join(""),
      html: "<p>" + block.segments.map((part, index) => escapeHtml(part) +
        (index in block.bold ? "<strong>" + escapeHtml(block.bold[index]) + "</strong>" : "")).join("") + "</p>",
    };
  }
  return {
    text: block.details.map(([label, value]) => label + ": " + value).join("\n"),
    html: "<p>" + block.details.map(([label, value]) =>
      "<strong>" + escapeHtml(label) + "</strong> " + escapeHtml(value)).join("<br>") + "</p>",
  };
}

function registrationEmail({ name, track, reference, leader, members, dashboard, teamCode, problemsOpenAt }: EmailContext) {
  if (!teamCode) throw new Error("Registration email requires a team code");

  const greeting = renderBlock(leader ? "Hi " + leader + "," : "Hi team leader,");
  const intro = renderBlock(emphasize`Thanks for registering for ${eventName}! Your team, ${name}, is registered for Round 1 with ${String(members.length)} members.`);
  const roster = renderBlock({ members });
  const signIn = "Use your team name and private team code to sign in. Share the code only with your registered teammates.";
  const roundOne = "Round 1 is free. Choose a problem within your registered domain and submit your idea through the team dashboard.";
  const timeline = roundTimeline
    .filter(({ id }) => ["checkpoint", "watchtower", "treasury", "portal"].includes(id))
    .map(({ title, date }): readonly [string, string] => [title, date]);
  if (problemsOpenAt) timeline.unshift(["Round 1 submissions open", problemsOpenAt]);
  const communityLabel = "Join the WhatsApp community";
  const communityDescription = "Get event updates and reminders from Andropedia.";
  const help = "Questions? Reply to this email and include your team reference ID.";
  const closing = "Warm regards,\nThe ANDROFORGE ’27 Organizing Team\nAndropedia, SRM Ramapuram";

  return {
    subject: eventName + " | Registration confirmed for " + name,
    textContent: [
      greeting.text, intro.text,
      ["Private team code: " + teamCode, "Team reference ID: " + reference, ...(track ? ["Domain: " + track] : [])].join("\n"),
      roster.text, signIn, roundOne,
      ["What happens next", ...timeline.map(([title, date], index) => `${index + 1}. ${title} — ${date}`)].join("\n"),
      "Open your team dashboard: " + dashboard,
      communityDescription + "\n" + communityLabel + ": " + andropediaWhatsAppCommunity,
      help, closing,
    ].join("\n\n"),
    htmlContent: `<html><body style="margin:0;padding:24px 16px;color:#18212a;background:#fff;font:16px/1.55 Arial,sans-serif">
      <div style="max-width:700px">
        ${greeting.html}${intro.html}
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f4f6;border:1px solid #dce1e6;border-radius:10px">
          <tr><td style="padding:16px 20px">
            <div style="color:#465563">Private team code</div>
            <strong style="display:block;font-size:25px;letter-spacing:1px">${escapeHtml(teamCode)}</strong>
            <div style="margin-top:10px;color:#465563">Team reference ID</div>
            <strong style="display:block;font-size:25px;overflow-wrap:anywhere">${escapeHtml(reference)}</strong>
            ${track ? `<div style="margin-top:10px">Domain: ${escapeHtml(track)}</div>` : ""}
          </td></tr>
        </table>
        ${roster.html}${renderBlock(signIn).html}${renderBlock(roundOne).html}
        <p style="margin-bottom:8px"><strong>What happens next</strong></p>
        <ol style="margin-top:0;padding-left:24px">
          ${timeline.map(([title, date]) => `<li style="margin-bottom:8px"><strong>${escapeHtml(title)}</strong><br>${escapeHtml(date)}</li>`).join("")}
        </ol>
        <p><a href="${escapeHtml(dashboard)}" style="color:#1747a6">Open your team dashboard</a></p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#effaf2;border:1px solid #2a9855;border-radius:10px">
          <tr><td style="padding:16px 20px">
            <strong>Join our WhatsApp community</strong><br>${communityDescription}<br>
            <a href="${andropediaWhatsAppCommunity}" style="display:inline-block;margin-top:12px;padding:10px 16px;background:#146c37;color:#fff;border-radius:6px;text-decoration:none;font-weight:bold">${communityLabel}</a>
          </td></tr>
        </table>
        ${renderBlock(help).html}${renderBlock(closing).html}
      </div>
    </body></html>`,
  };
}

export function participantEmail(kind: string, data: EmailContext) {
  if (kind === "round_registered") return registrationEmail(data);
  const { name, reference, leader, members, dashboard, paymentPage, entryPassPage,
    teamCode, submission, invitation, logistics, correctionNote } = data;
  const invitationDetails = invitation && details(["Fee", invitation.fee], ["Payment deadline", invitation.deadline], ["Refund policy", invitation.refund]);
  const referenceDetails = details(["Team reference ID", reference]);
  let title: string;
  let blocks: EmailBlock[];
  let link: { label: string; url: string } | undefined;
  let closing = signature;
  switch (kind) {
    case "submission_received":
      if (!submission) throw new Error("Submission confirmation requires the submitted revision");
      const round = submission.stage === "final" ? "Final event" : "Round 1";
      title = round + " submission received for " + name;
      blocks = [
        emphasize`We’ve received ${submission.title}, the ${round} submission for ${name}. Thank you for the work your team put into it.`,
        details(["Submission revision", String(submission.version)], ["Received on", submission.receivedAt], ["Team reference ID", reference]),
        "You can review your submitted files and links in your team dashboard." +
          (round === "Round 1" ? " We’ll email you when the Round 1 results are published." : ""),
      ];
      link = { label: "Team dashboard", url: dashboard };
      break;
    case "round_selected":
      if (!invitationDetails) throw new Error("Selection email requires payment terms and deadline");
      title = name + " has been selected";
      blocks = [
        emphasize`Congratulations to ${name} on placing among the top 50 teams in Round 1. We’re pleased to invite your team to the in-person hackathon at SRM Ramapuram on ${eventDates}.`,
        invitationDetails,
        "Sign in to view the payment instructions and upload your transaction receipt. Your seat is confirmed once the organizers verify your payment. If you don’t intend to attend, please let us know so we can offer the seat to a waitlisted team.",
      ];
      link = { label: "Payment link", url: paymentPage };
      break;
    case "round_not_selected":
      title = "Round 1 result for " + name;
      blocks = [
        (submission ? "Thank you for submitting " + submission.title + " for Round 1. " : "Thank you for taking part in Round 1. ") +
          "After reviewing the submissions, we’re unable to offer " + name + " a place in the in-person hackathon.",
        "We appreciate the time and effort your team put into developing and presenting your idea. Thank you for being part of " + eventName + ".",
      ];
      break;
    case "round_waitlisted":
      title = "Waitlist status for " + name;
      blocks = [
        emphasize`${name} has been placed on the waitlist for the ANDROFORGE ’27 in-person hackathon on ${eventDates} at SRM Ramapuram.`,
        "If a seat becomes available, we’ll invite teams in waitlist order. Your invitation will include the payment instructions and deadline.",
        emphasize`${"No payment is due while your team is on the waitlist."}`,
        "You can check your latest status in your team dashboard.",
      ];
      link = { label: "Team dashboard", url: dashboard };
      break;
    case "backup_invited":
      if (!invitationDetails) throw new Error("Waitlist invitation requires payment terms and deadline");
      title = "A seat is available for " + name;
      blocks = [
        "A seat has become available, and we’re pleased to invite " + name + " to join the in-person hackathon at SRM Ramapuram on " + eventDates + ".",
        invitationDetails,
        "To accept the offer, sign in, complete your payment, and upload the receipt by the deadline. We’ll confirm your seat after verifying the payment. If we don’t receive your payment proof by the deadline, we may offer the seat to the next team on the waitlist.",
      ];
      link = { label: "Payment link", url: paymentPage };
      break;
    case "approved":
    case "final_confirmation":
      if (!logistics) throw new Error("Confirmation email requires event logistics");
      const approved = kind === "approved";
      title = approved ? "Seat confirmed and entry QR for " + name : "Final reporting instructions for " + name;
      blocks = [
        approved
          ? "We’ve verified the payment for " + name + ", and your seat at " + eventName + " is confirmed. Your team’s entry QR code is active and attached to this email."
          : "Your team’s seat at " + eventName + " is confirmed. Here are the final reporting instructions for " + name + ".",
        details(["Event dates", eventDates], ["Reporting time", logistics.reporting], ["Venue", logistics.venue], ["Team reference ID", reference]),
        (approved ? "Please save the attached QR code and have it ready at check-in. " : "Have your team’s entry QR code ready at check-in. ") +
          "Share it only with your registered teammates. Each participant should bring " + logistics.id + " and " + logistics.items + ".",
        "We look forward to welcoming your team to SRM Ramapuram.",
      ];
      link = { label: "Team dashboard and entry pass", url: entryPassPage };
      closing += "\nAndropedia, SRM Ramapuram";
      break;
    case "received":
      title = "Payment proof received for " + name;
      blocks = ["We’ve received your payment proof. The organizers will email the active team entry QR after verifying your payment.", referenceDetails];
      link = { label: "Team dashboard", url: dashboard };
      break;
    case "correction":
      title = "Payment correction requested for " + name;
      blocks = ["Finance needs a correction. Sign in to upload updated proof while your payment window is open.", referenceDetails];
      if (correctionNote) blocks.push(details(["Finance note", correctionNote]));
      link = { label: "Payment link", url: paymentPage };
      break;
    case "team_code_reset":
      if (!teamCode) throw new Error("Code reset email requires a team code");
      title = "New private team code for " + name;
      blocks = ["An organizer reset your private team code. Use the new code for your next sign-in.", details(["Private team code", teamCode], ["Team reference ID", reference])];
      link = { label: "Team dashboard", url: dashboard };
      break;
    default:
      title = "Registration update for " + name;
      blocks = [referenceDetails];
      link = { label: "Team dashboard", url: dashboard };
  }
  const rendered = [
    renderBlock(leader ? "Dear " + leader + "," : "Dear team leader,"),
    ...blocks.map(renderBlock),
    ...(link ? [{
      text: link.label + ": " + link.url,
      html: '<p><a href="' + escapeHtml(link.url) + '">' + escapeHtml(link.label) + "</a></p>",
    }] : []),
    renderBlock(closing),
  ];
  return {
    subject: eventName + " | " + title,
    textContent: rendered.map(block => block.text).join("\n\n"),
    htmlContent: "<html><body>" + rendered.map(block => block.html).join("") + "</body></html>",
  };
}
