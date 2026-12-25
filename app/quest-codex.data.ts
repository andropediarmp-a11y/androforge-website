export const codexResources = {
  schedule: "/resources/event-schedule.pdf",
  presentationTemplate: {
    preview: "/resources/androforge-participant-template.pdf",
    download: "/resources/androforge-participant-template.pptx",
  },
};

export const chapters = [
  {
    title: "Quest overview",
    icon: "◇",
    introduction: "Round 1 is the online idea-screening stage. ANDROFORGE is an open-innovation hackathon. Choose one of the listed domains, identify a problem within it, and propose an original, technically feasible solution.",
    subtitle: "Submission at a glance",
    rules: [
      "PDF (preferred) or PPTX, up to eight slides including the cover.",
      "Submit a Google Drive or Google Slides link to the file.",
      "Include your team name, Team Reference ID and every team member’s name.",
      "Credit external sources. A working prototype is optional.",
    ],
  },
  { title: "Screening rubric", icon: "★" },
  {
    title: "Eligibility and team rules",
    icon: "◆",
    introduction: "Round 1 is free. Register 2 to 4 students from the same university, including the team leader, and choose one track.",
    rules: [
      "Each team must submit one original idea within its registered domain.",
      "Up to 50 teams advance to the 24-hour, in-person hackathon. Up to 10 backup teams join the waitlist in rank order.",
      "Shortlisted teams receive payment instructions after results. A verified payment confirms your seat.",
    ],
  },
  {
    title: "Submission guidelines",
    icon: "▤",
    introduction: "Paste your Google Drive or Google Slides link in Round 1 in the team dashboard.",
    rules: [
      "Submit a PDF (preferred) or PPTX with up to eight slides including the cover.",
      "Use any Google account. Set General access to Anyone with the link (Viewer) and keep the file accessible through evaluation.",
      "Include the team name, Team Reference ID and the names of all members.",
      "Explain the problem you identified, how it fits your domain, and how your proposed solution can be built. A working prototype is optional.",
      "Credit any external sources you use.",
    ],
  },
  {
    title: "Event resources",
    icon: "▦",
    introduction: "Download the event schedule below for the registration, submission, and hackathon dates.",
  },
  {
    title: "Before you submit",
    icon: "✓",
    rules: [
      "Check the team information, chosen domain and slide count.",
      "Open your presentation and check that the slides are readable.",
      "After submitting, check the saved revision in your team dashboard.",
    ],
  },
] as const;
