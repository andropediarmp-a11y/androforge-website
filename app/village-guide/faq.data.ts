import type { EventContent } from "@/lib/workflow";

export type FaqEntry = {
  id: string;
  question: string;
  answer: string[];
  link?: { href: string; label: string };
};

export const guideGreeting = "Greetings, adventurer! Preparing for your quest? Ask me anything about ANDROFORGE.";

export function registrationFaq({ logistics }: Pick<EventContent, "logistics">): FaqEntry[] {
  return [
    {
      id: "eligibility",
      question: "Who can register?",
      answer: ["Teams of 2 to 4 students from the same university can register for free. Count the team leader in the team size."],
    },
    {
      id: "open-innovation",
      question: "Can we choose our own problem?",
      answer: ["Yes. ANDROFORGE is an open-innovation hackathon. Your team must choose one of the listed domains and propose its own solution to a problem within that domain."],
    },
    {
      id: "submission",
      question: "How do we submit our idea?",
      answer: ["Use a presentation or PDF from any Google account. Set General access to Anyone with the link (Viewer), then paste the Google Drive or Google Slides link in your team dashboard by 9 January 2027 at 11:59 PM IST."],
    },
    {
      id: "venue",
      question: "Where does the final take place?",
      answer: ["Shortlisted, payment-confirmed teams participate in person at SRM Ramapuram."],
    },
    {
      id: "payment",
      question: "When do teams pay?",
      answer: ["Selected teams receive a payment invitation after Round 1 results. Sign in with your team name and private code to see your result and any payment offer."],
    },
    {
      id: "entry-pass",
      question: "When can I use my team QR pass?",
      answer: ["The team leader receives the active entry QR after finance verifies payment."],
    },
    ...(logistics ? [{ id: "logistics", question: "Food and accommodation", answer: [logistics] }] : []),
    {
      id: "support",
      question: "Who can I contact for help?",
      answer: ["You can call the registration support crew or email Andropedia."],
      link: { href: "#support", label: "Go to Support & Contact" },
    },
  ];
}
