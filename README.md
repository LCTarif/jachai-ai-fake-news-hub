# Jachai (যাচাই): AI Fake News Hub with an AI Claim Analyzer

Jachai is a student fact-checking prototype built during the YSSE internship (AI Integration & Cybersecurity Wing).
Assignments 05 to 07 built the hub (claims, fictional-story investigations, source checks, bias comparison, dashboard).
Assignment 08 tested it with Postman, Playwright, k6 and OWASP ZAP and added security headers.
**Assignment 10 (Week 10: AI API & Integration Basics)** adds one AI-powered feature: the **AI Claim Analyzer**.

## The AI Claim Analyzer

Paste a news claim or headline. The Gemini API returns a first-pass label with reasons:

| Field | Meaning |
|---|---|
| `label` | Real, Fake or Suspicious |
| `confidence` | The model's own 0-100 estimate (High 80-100, Medium 50-79, Low 0-49). Not a probability that the claim is true. |
| `summary`, `reasons`, `red_flags` | Why the model chose the label |
| `evidence_to_check` | Kinds of sources a human should open (no links: the model is told not to invent URLs, and the server removes any) |

The result is an **AI suggestion, not a verdict**. A reviewer can send it to the Claims desk as a *Pending* claim for human checking.

## How it works

```text
Browser (site/, page A6 "AI Analyzer")
   │  POST /api/analyze-claim  { "claim": "..." }
   ▼
Netlify Function (netlify/functions/analyze-claim.mjs)
   │  adds the API key from the GEMINI_API_KEY environment variable
   │  POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent
   ▼
Gemini API (free tier, Google AI Studio)
   │  JSON answer that follows a response schema
   ▼
Function checks the JSON (label, 0-100 range, no links) and returns it to the page
```

The API key is never sent to the browser and is not in this repository.

- **API:** Gemini API `generateContent` (REST), free tier from Google AI Studio
- **Model:** `gemini-3.5-flash-lite` (change with the `GEMINI_MODEL` variable; backup `gemini-3.1-flash-lite`)
- **Settings:** temperature 0.2, JSON output with a response schema, 20 s timeout
- **Input rules:** 8 to 1500 characters; the claim is wrapped in `<claim>` tags and treated as data, not instructions
- **Errors handled:** empty or too long input, missing or rejected key, unknown model, rate limit (429), timeout, AI service down, blocked or empty answer, invalid JSON

## Run it locally

Requires Node.js 22 or newer. No packages to install.

```bash
cp .env.example .env        # then put your own key after GEMINI_API_KEY=
node dev-server.mjs         # open http://127.0.0.1:8888/#/analyzer
```

`dev-server.mjs` serves `site/` with the same security headers as Netlify and runs the function at `/api/analyze-claim`.

## Deploy on Netlify

1. Import this repository in Netlify. `netlify.toml` sets the publish folder (`site`) and the functions folder.
2. In **Site configuration → Environment variables**, add `GEMINI_API_KEY` with your key (scope: Functions).
3. Deploy. The analyzer is at `/#/analyzer`.

## API tests (Postman)

`postman/` holds the Postman collection (15 requests, 91 tests) and an environment template with an empty `GEMINI_API_KEY`.
Folder A calls the Gemini API directly (normal, JSON output, wrong key, no key, unknown model, bad body); folder B calls this site's `/api/analyze-claim` (true, false, Bangla, prompt injection, GET, empty, too short, too long, not JSON).

## Project structure

```text
site/                          the Jachai web app (HTML, CSS, vanilla JS, _headers with CSP)
  js/app.js                    all pages, including renderAnalyzer() for the AI Analyzer
netlify/functions/
  analyze-claim.mjs            server-side Gemini call, validation and error handling
postman/                       Postman collection + environment template (no key)
dev-server.mjs                 local test server
netlify.toml                   Netlify build settings
.env.example                   template for the API key (the real .env is git-ignored)
```

## Limits

- The model cannot browse the web, so recent events may be labelled wrongly or as Suspicious.
- The free tier allows a limited number of requests per minute and per day; when the limit is hit, the page asks the user to wait.
- Data saved on the Claims desk lives in the visitor's own browser (LocalStorage), as in the original prototype.

---
Tariful Hoque · IT Intern, AI Integration & Cybersecurity Wing, YSSE · Educational prototype.
