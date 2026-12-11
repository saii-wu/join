# SAII join form

The one way into SAII. QR codes at events, the Instagram bio, LinkedIn and the website all link here. The Academy team reviews applications every week and assigns people to Partners, Labs, Academy or Studio. Applicants never pick a team themselves.

- Live: https://saii-wu.github.io/join/ (later saii.at/join)
- QR codes live in `qr/`. Make one for another tag on a Mac (no installs): `swift scripts/qr.swift "https://saii-wu.github.io/join/?src=ig" qr/join-ig.png 1200`.
- Tag the link with where people come from: `?src=kickoff`, `?src=ig`, `?src=linkedin`, `?src=site`. Lowercase letters, digits, `-` and `_`, up to 32 characters. No tag = `direct`.

## How it works

```
phone ──POST text/plain JSON──▶ Apps Script web app ──▶ Google Sheet "SAII Applications"
  │                              (club account)          tab Applications: one row per application
  │                                    │                 tab raw (hidden): the original JSON, as a backup
  └─ draft in localStorage             └──▶ confirmation email from contactsolutionsaii@gmail.com
```

- **Page** (`index.html`, `src/`): static Vite + TypeScript, no runtime libraries. One question per screen. Answers are saved on the device after every step and cleared only after a successful send. Sending retries on its own (timeout, three retries with backoff, waits for the connection when offline). If everything fails, the applicant gets "Try again" and a prefilled email to the club as a last resort.
- **Backend** (`apps-script/`): bound to the sheet, deployed as a web app that runs as the club account. It validates everything again, drops bots (hidden honeypot field, forms filled in under 4 seconds), rate-limits (3 per email per 10 min, 120 per minute overall) and never stores the same submission twice: retries carry the same `submissionId`. It writes the row first and emails second, so a Gmail problem never loses an application.
- **Email quota**: a free Gmail account can send 100 emails a day from Apps Script. Past that, emails are marked `queued` and a trigger sends them every 10 minutes once quota is back.
- **Retention**: a daily trigger deletes applications older than 12 months, except people with status `joined`. This matches the privacy note.

No keys or passwords live in this repo. The web app URL in `src/config.ts` is public by design, because the browser calls it.

## The sheet

"SAII Applications" in the Google Drive of contactsolutionsaii@gmail.com. The backend lives inside it (Extensions → Apps Script). Share it only with the people who review applications, never with "anyone with the link".

| Column | Filled by | Notes |
|---|---|---|
| Submitted at | form | Vienna time |
| Status | team | `new` → `reviewed` → `proposed team` → `lead call` → `joined` / `pool` / `no` |
| Assigned team | team | Partners, Labs, Academy, Studio |
| Notes | team | free text |
| First name … Experience (text) | form | LinkedIn and GitHub/portfolio in separate columns |
| Wants to do | form | the options the person picked, max two |
| Suggested teams | form | internal hint, never shown to applicants: Build → Labs, Partners → Partners, Teach → Academy, Create → Studio |
| Source | form | from `?src=` |
| Consent | form | version of the privacy note they agreed to |
| Confirmation email | form | `sent`, `queued`, `pending` or `failed: …` |
| Submission ID | form | used to drop duplicates |

## Changing the questions

- Lists (universities, levels, semesters, the "What do you want to do" options): `src/options.json`. The form and the server both read it.
- Copy (headings, hints): `index.html`. Error messages: `src/messages.ts`.
- Rules (required fields, lengths): `src/validate.ts` and `validateApplication` in `apps-script/Code.js`. They must match; `tests/fixtures.ts` runs the same cases against both.
- Team mapping: `INTEREST_TEAMS` in `apps-script/Code.js`.

Then:

```bash
npm test                 # must pass
npm run gas:push         # copies options.json into the script and uploads it
npx clasp update-deployment <DEPLOYMENT_ID>   # makes the live web app use the new code
git push                 # GitHub Actions tests, builds and publishes the page
```

The deployment ID is in the Apps Script editor under Deploy → Manage deployments. Updating that deployment keeps the URL the same, so the page does not need to change.

`clasp` needs a `.clasp.json` in the repo root. It is not committed, because it holds the sheet's ID and this repo is public. To get one: open the sheet, Extensions → Apps Script → Project Settings, copy the Script ID, and create the file:

```json
{ "scriptId": "<SCRIPT_ID>", "rootDir": "apps-script" }
```

You also need `npx clasp login` with the club account (or an account the script is shared with).

## Working on it

```bash
npm install
node scripts/mock-server.mjs   # local stand-in for the backend, runs the real Code.js logic
npm run dev                    # http://localhost:5173, talks to the mock (see .env.development.local)
npm test                       # unit tests for page and server
```

`.env.development.local` (not committed) holds `VITE_ENDPOINT=http://localhost:8787`. The mock takes `--fail-first=2` to drop the first requests and `--delay-ms=3000` for a slow network.

First-time backend setup on a new account: enable the Apps Script API at https://script.google.com/home/usersettings, `npx clasp login`, `npx clasp create-script --type sheets --title "SAII Applications" --rootDir apps-script`, `npm run gas:push`, run `setup` once in the editor and allow access, then `npx clasp create-deployment`.
