type TeamProgress = {
  resultStatus: "selected" | "waitlisted" | "not_selected" | null;
  paymentStatus: "not_due" | "pending" | "approved" | "needs_correction";
  wave: "primary" | "backup" | null;
  deadline: string | null;
  canPay: boolean;
  passQr: string | null;
  projects: { stage: "round_one" | "final"; version: number }[];
  roundOneOpen: boolean;
  finalOpen: boolean;
  schedule: {
    roundOneOpensAt: string;
    roundOneClosesAt: string;
    resultsOpenAt: string;
    finalOpensAt: string | null;
    finalClosesAt: string | null;
  };
};

type NextAction = {
  status: string;
  detail: string;
  time?: { label: string; at: string | number };
  link?: { href: string; label: string };
};

const submission = { href: "/dashboard/round-one", label: "Open Round 1" };
const payment = { href: "/dashboard/payment", label: "Open payment details" };
const announcements = { href: "/dashboard/announcements", label: "View announcements" };
const final = { href: "/dashboard/submission", label: "Open final submission" };
const entry = { href: "/dashboard/pass", label: "View entry pass" };

export function teamNextAction(team: TeamProgress, now = Date.now()): NextAction {
  const roundOne = team.projects.find(project => project.stage === "round_one");
  const finalProject = team.projects.find(project => project.stage === "final");
  const { schedule } = team;

  if (team.paymentStatus === "approved") {
    if (team.finalOpen && schedule.finalClosesAt) return {
      status: finalProject ? "Final submission saved · revision " + finalProject.version : "Final submission open",
      detail: finalProject ? "Your team can revise its project until the window closes." : "Submit your team’s final presentation and project links.",
      time: { label: "Final submissions close", at: schedule.finalClosesAt },
      link: final,
    };
    if (schedule.finalOpensAt && now < Date.parse(schedule.finalOpensAt)) return {
      status: team.passQr ? "Entry pass active" : "Seat confirmed",
      detail: "Have your team’s entry pass ready. You can submit your final project when the window opens.",
      time: { label: "Final submissions open", at: schedule.finalOpensAt },
      link: entry,
    };
    return {
      status: team.passQr ? "Entry pass active" : "Seat confirmed",
      detail: team.passQr ? "Save your team’s QR and bring a college ID for each participant." : "Check the entry pass page for your team’s QR.",
      link: entry,
    };
  }
  if (team.paymentStatus === "pending") return {
    status: "Payment under review", detail: "Finance is checking your receipt. Check the payment page for updates.",
    link: payment,
  };
  if (team.canPay && team.deadline) return {
    status: team.paymentStatus === "needs_correction" ? "Payment correction required" : team.wave === "backup" ? "Waitlist payment invitation open" : "Payment invitation open",
    detail: team.paymentStatus === "needs_correction" ? "Read the finance note and submit corrected payment details." : "Pay the team fee and upload your receipt to reserve your seat for verification.",
    time: { label: "Pay and upload proof by", at: Date.parse(team.deadline) - 1 },
    link: payment,
  };
  if (team.deadline && now >= Date.parse(team.deadline)) return {
    status: "Payment window closed", detail: "Check your payment status for details about the expired offer.", link: payment,
  };
  if (team.paymentStatus === "needs_correction") return {
    status: "Payment correction required", detail: "Read the finance note for instructions.", link: payment,
  };
  if (team.resultStatus === "waitlisted") return {
    status: "On the waitlist", detail: "Check your team dashboard and the leader’s email for a seat offer.", link: announcements,
  };
  if (team.resultStatus === "selected") return {
    status: "Selected for the in-person hackathon", detail: "Check your invitation email and payment page for access.", link: payment,
  };
  if (team.resultStatus === "not_selected") return {
    status: "Round 1 result available", detail: "Your team was not selected for the in-person hackathon.",
  };
  if (team.roundOneOpen) return {
    status: roundOne ? "Round 1 submitted · revision " + roundOne.version : "Registered · Round 1 submission pending",
    detail: roundOne ? "Your team can revise its submission before the deadline." : "Submit your team’s idea within its registered domain from the Round 1 page.",
    time: { label: "Round 1 submissions close by", at: Date.parse(schedule.roundOneClosesAt) - 1 },
    link: submission,
  };
  if (now < Date.parse(schedule.roundOneOpensAt)) return {
    status: "Registration confirmed", detail: "Choose a problem within your registered domain and prepare your idea for Round 1.",
    time: { label: "Round 1 submissions open", at: schedule.roundOneOpensAt },
    link: submission,
  };
  return {
    status: roundOne ? "Round 1 submitted · revision " + roundOne.version : "Round 1 closed · no submission",
    detail: roundOne ? "Check the dashboard for published results." : "The submission deadline has passed.",
    ...(roundOne && now < Date.parse(schedule.resultsOpenAt) ?
      { time: { label: "Results scheduled for", at: schedule.resultsOpenAt } } : {}),
    link: roundOne ? announcements : submission,
  };
}
