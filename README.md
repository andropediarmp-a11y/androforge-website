# AndroForge '27

AndroForge is the hackathon website for Andropedia at SRM Ramapuram. It serves the public event site, team registration and submissions, and the organizer, finance, entry, and judge workflows.

## Fork and run locally

1. Fork [the official repository](https://github.com/andropediarmp-a11y/androforge-website) to your GitHub account.
2. Clone your fork, add the official repository as `upstream`, and create a branch.

   ```bash
   git clone https://github.com/YOUR_GITHUB_USERNAME/androforge-website.git
   cd androforge-website
   git remote add upstream https://github.com/andropediarmp-a11y/androforge-website.git
   git switch -c your-feature
   npm ci
   npm run dev
   ```

3. Open [localhost:3000](http://localhost:3000). Use Node.js 24 and npm to match the development environment.
4. For backend workflows, configure a development Supabase project as described below. For the complete visual experience, obtain the approved runtime assets from the organizers and place them under their original `public/` paths. The source-only repository excludes artwork, fonts, audio, PDFs, and reference archives.

Run `npm run typecheck` and `npm run build` before opening a pull request. Push your feature branch to your fork and open the pull request against the official `main` branch. Run `npm start` after a production build to serve it locally.

## Architecture

The project uses Next.js App Router, React, and TypeScript. The landing page renders on the server, with client components for the hero, railway, and registration quest. The realm explorer is embedded as a same-origin iframe with shared district data and modal logic for its desktop map and mobile carousel.

```text
app/
  page.tsx                 Public landing page
  register/                Registration quest, receipt, and Forge Oath
  login/                   Team sign-in
  dashboard/               Team workspace and protected routes
  admin/, staff/, judge/   Role-specific operational screens
  api/[[...action]]/       API dispatcher
lib/
  workflow.ts              Shared event and application rules
  round-workflow.ts        Round 1 schemas, milestones, and presentation limits
  backend.ts               Supabase setup, QR passes, and email delivery
  round-backend.ts         Registration, sessions, submissions, and payments
  organizer-review.ts      Round 1 scoring, verification, and ranking
  judging-backend.ts       Judge access and evaluations
  project-storage.ts       Private uploads and signed presentation access
public/
  realm-explorer/          Standalone HTML, CSS, JS, and district data
  audio/, fonts/           Browser-side scripts and styles
supabase/
  migrations/              Postgres schema, permissions, and workflow functions
  tests/                   SQL regression checks
```

Team sign-in uses the team name and private code to establish a server-validated session. Staff sign in with Supabase Auth, and API permission checks use the staff roles in Postgres. Postgres functions enforce transactional registration, selection, payment, and attendance rules. Uploads use signed URLs and private buckets. Brevo delivers transactional messages recorded in the email queue.

## Configure the backend

1. Use a separate Supabase project for development. Apply the SQL files in `supabase/migrations/` in filename order. Create development staff users in Supabase Auth and assign their user IDs roles in `public.staff`.
2. Create a local, Git-ignored `.env.local`. Set the following variables using development credentials.

   | Variables | Purpose |
   | --- | --- |
   | `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Server-only Supabase API credentials |
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser client for staff sign-in and signed uploads |
   | `APP_URL` | Use `http://localhost:3000` locally. Set the public origin in deployment. |
   | `ENTRY_PASS_SECRET` | Stable, randomly generated server secret of at least 32 characters for team credentials and passes |
   | `EMAIL_JOB_SECRET`, `BREVO_API_KEY` | Email worker authorization and server-only Brevo API credentials |
   | `EMAIL_FROM`, `EMAIL_FROM_NAME` | Verified Brevo sender address and optional display name. Replies go to the sender address. |
   | `PAYMENT_RECIPIENT_UPI_ID` | Independently verified UPI address. Production payment settings and team payment offers must match it. |
   | `EVENT_NAME`, `EVENT_REPORTING`, `EVENT_VENUE`, `EVENT_WHAT_TO_BRING`, `EVENT_ID_REQUIREMENTS` | Event details used in transactional email |
   | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Configure both for public traffic and rebuild after changing the public site key |

3. Restart the dev server after editing the environment. Use the Supabase HTTPS project URL for the app. Keep the Postgres connection string in your migration environment.
4. Before deploying, configure a verified Brevo sender and a scheduler that calls `POST /api/jobs/email` with a bearer token matching `EMAIL_JOB_SECRET`. Registration attempts confirmation delivery automatically. The scheduled worker handles queued retries and date-triggered jobs.
5. Schedule `POST /api/jobs/announcements` with the same bearer token once a minute. This publishes due staff announcements to the team dashboard and processes their email queue. Teams share read status across their signed-in devices.

Run the SQL scripts in `supabase/tests/` after migrations on a disposable test database with the required Supabase schemas. For browser testing, use test teams and a development inbox.
