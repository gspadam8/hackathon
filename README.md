# ProposalForge AI

Landing page and web app that turns a short client brief into a six-section B2B proposal (Gemini), lets you edit it inline, emails it to the client (Brevo), and logs every proposal and send to a Google Sheet automatically.

## Structure
- `public_html/` : Vercel root directory
  - `index.html` : landing page and app (responsive)
  - `api/generate.js` : Gemini proposal generator, then logs to Sheet
  - `api/send.js` : Brevo email sender, then logs to Sheet
  - `lib/sheet.js` : sends one row to the Google Sheet (never blocks the main flow)
  - `vercel.json` : function settings
- `apps-script/Code.gs` : paste into the Google Sheet's Apps Script editor

## Environment variables (set in Vercel, never in code)
- `GEMINI_API_KEY`
- `GEMINI_MODEL` (optional, default `gemini-2.0-flash`)
- `BREVO_API_KEY`
- `BREVO_SENDER_EMAIL` (verified Brevo sender)
- `BREVO_SENDER_NAME` (optional)
- `SHEET_WEBHOOK_URL` (Apps Script web app URL, ends in `/exec`)
- `SHEET_SECRET` (same value as the SECRET script property in Apps Script)
