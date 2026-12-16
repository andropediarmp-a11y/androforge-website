# OVERWORLD — design handoff

## Start here
Extract the full ZIP, then open `directory.html` for the labelled page map or `index.html` for the cinematic landing. `pixel-index.html` is the byte-for-byte original standalone hero. `index.html` adds only a post-hero portal section and a link inside the existing registration modal. The hero markup, styling, camera and scroll script are unchanged.

For reliable local-storage behavior, optionally run `python -m http.server 8000` in this folder and visit `http://localhost:8000/directory.html`. No dependencies required for browsing.

## Page inventory
| File | Audience | Purpose |
|---|---|---|
| index.html | Public | Cinematic landing |
| pages/01-event.html | Public | Event guide: Tracks, timeline, prizes, sponsors and FAQ. |
| pages/02-tracks.html | Public | Problem statements: Explore six proposed tracks and illustrative challenges. |
| pages/03-registration.html | Participant | Team registration: Team, leader and member information. |
| pages/04-payment.html | Participant | UPI payment: Payment proof, UTR, transaction time and sender bank. |
| pages/05-confirmation.html | Participant | Registration confirmation: Acknowledgement and verification-pending state. |
| pages/06-login.html | Participant | Team access: Team ID and unique access code entry. |
| pages/07-dashboard.html | Participant | Participant dashboard: Team status, event progress and resources. |
| pages/08-team.html | Participant | Team details: Team roster and contact details. |
| pages/09-pass.html | Participant | QR attendance pass: Unique team QR and attendance status. |
| pages/10-submission.html | Participant | Project submission: Upload presentation and add repository and demo links. |
| pages/11-admin.html | Organizer | Control centre: Overview of registrations, payments and check-ins. |
| pages/12-registrations.html | Organizer | Registration records: Search and inspect team registrations. |
| pages/13-verification.html | Organizer | Payment verification: Review proof and mark payment verified or rejected. |
| pages/14-checkin.html | Organizer | Entry check-in: Scan or enter a team code; avoid duplicate check-ins. |
| pages/15-announcements.html | Organizer | Announcements: Preview event-wide messages. |
| pages/16-judge-access.html | Judge | Judge access: Role-specific access and team QR lookup. |
| pages/17-evaluation.html | Judge | Team evaluation: Score five criteria out of ten and add feedback. |
| pages/18-results.html | Organizer | Scoreboard: Review aggregated judging results and export preview. |

## Design decisions
- Original pixel-index is the source of truth for the landing hero; do not replace it with the portal concept screenshots.
- New screens adopt navy, stone and wood frames, moss, cyan/purple highlights and the same custom vector pixel lettering. Six track illustrations are cropped from the supplied landing reference. No full mockup screenshot is used as a functional page.
- Nine reference images have conflicting event names, dates, fees, sponsors and counts. Retain OVERWORLD branding; use TBA where official details are unknown. Example records and team sizes are illustrative.
- Keep the UPI payment step separate from payment verification. Registration acknowledgement is not proof of payment. Production QR and confirmation email should follow the approved workflow.
- This is a static front-end prototype. Forms demonstrate navigation, validation and local UI feedback; only selected nonsensitive demo team fields may be stored locally. Use fictional data. No actual money, QR admission, uploads, authentication, camera scanning, email, payments, or backend are connected. Admin and judge views are intentionally accessible from the directory for review only.
- The sample team QR encodes OVERWORLD-DEMO:AND27-0427 and is not a real pass or payment QR. Scores and status examples are not synchronized across pages.

## Codex implementation
Preserve the original hero exactly. Treat these pages as high-fidelity references, extract shared UI components and map routes to your existing stack. Implement server-side role authorization, team-code validation, durable submissions, payment verification, idempotent check-in, QR signing, and judge assignment/score persistence. Replace illustrative event data with confirmed values. Use `references/` for visual direction only.
