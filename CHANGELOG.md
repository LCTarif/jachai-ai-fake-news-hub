# Changelog

All notable changes to Jachai. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [2.5.0] - 2026-12-31

Security and feedback round.

### Added
- "Not checked by a person" beside every AI label, so a cropped screenshot still says it. After a human review, the ML Check shows "Reviewed by a person" instead.
- "Delete all my data here" on the Data desk.
- `npm run check`: looks for keys in the files and in all old commits, for npm packages and for code from other websites. It runs in GitHub Actions.
- `npm run load`: up to 400 users at the same moment on a local copy with a simulated Gemini.
- One visitor limit shared by all server copies. It is off until a Redis address is set.
- `tests/week13-hardening.test.mjs` (15 tests).

### Changed
- The AI endpoints refuse a request without an `Origin` header (risk R-03).
- The fonts come from this site, and the security header allows no other website (risk R-14).

### Fixed
- Reset also forgets the saved name (risk R-09).

The models, the test results of the models, the database key, `seedVersion` and the backup format did not change.

## [2.4.0] - 2026-12-30

ML-based fake news detection (Week 13).

### Added
- **ML Check** page (`#/ml`): two trained models, one for English and one for Bangla, run in the browser and answer Real, Fake or Uncertain.
- Risk warnings, a second opinion from the AI, a separate evidence panel, and a human review of every answer.
- A history of checks with its own storage key (`jachai:v1:ml-history`), CSV and JSON export, and a flag for repeated texts.
- A performance page with the test results, confusion matrices, common errors and agreement with human reviews.
- `tests/ml-parity.test.mjs` (275 texts, same answers as the Python model) and `tests/ml-check.test.mjs` (36 tests).
- The second version of the models, trained without the names of parties, leaders and religious groups. Swapping such a name moves the score by less than 0.5 points.
- An Experimental mark on every English answer, and the result on 200 new claims on the performance page.

### Changed
- A claim that comes from the ML Check always starts as Pending. It needs a method, evidence, a source and a reviewer name before it can get a verdict. `store.js` enforces this, also for an imported backup file.
- Text under 20 words never gets the answer Real.

### Fixed
- Every page now has a main heading (`h1`).
- Buttons and lists are at least 44px high on a phone.
- Tables that scroll sideways can be scrolled with the keyboard.

The database key, `seedVersion` and the backup format did not change.

## [2.3.0] - 2026-12-22

AI security & responsible use (Week 12). See [SECURITY.md](SECURITY.md).

### Security
- The visitor IP for the rate limits now comes only from the header the hosting platform sets itself, so a fake IP header no longer resets the limit.
- Phone numbers, email addresses and ID numbers are replaced with `[phone]`, `[email]` and `[id number]` before a claim is sent to Gemini; the answer lists what was hidden.
- Invisible (zero-width) and punctuation-only claims are refused before any AI call.
- The older Netlify deployments (`redesign`, `main`) received the same server protection: origin check, visitor limits, claim cleaning and masking.

### Added
- Privacy notice on the AI Claim Analyzer, the RAG Evidence Checker and the dashboard quick check.
- Today's date in the analyzer prompt, and a rule never to claim what news outlets did or did not report.
- `tests/week12-fixes.test.mjs` with 16 regression tests (74 server tests in total).
- `SECURITY.md`, `CHANGELOG.md` and `LICENSE`.

### Changed
- Very recent events ("yesterday", "last night", "গতকাল" and similar) are labelled *Suspicious*.
- Analyzer confidence is capped at 85, because the analyzer has no sources to show.

### Fixed
- Pressing Enter on a table row opened the detail panel and closed it again at once (SQA N1).
- A search of only spaces showed "0 of 63" instead of all claims (SQA N3).

## [2.2.0] - 2026-12-18

### Added
- Deployment on Vercel (`api/` entry points and `vercel.json`), a 404 page, `robots.txt` and `sitemap.xml`.
- Per-visitor limits, a daily cap and a one-hour answer cache on both AI endpoints.

### Fixed
- All 34 bugs from the two SQA rounds of 13 and 17 December 2026, including a strict Content-Security-Policy, safe origin checks, form range checks, safe CSV export, checked backup import, keyboard and contrast fixes, and RAG page fixes.

## [2.1.0] - 2026-12-15

### Added
- RAG Evidence Checker (Week 11): knowledge base of 89 documents, `gemini-embedding-001` vector search, grounded answers with checked citations, a grey zone where vector and keyword search must agree, and a clearly marked AI opinion when nothing is in the knowledge base.

## [2.0.0] - 2026-12-13

### Changed
- Public redesign: light workspace with sidebar navigation, dark mode, About page, analyzer progress steps, phone layout and link preview.

## [1.1.0] - 2026-12-10

### Added
- Postman collection for the Gemini API and the analyzer endpoint, `npm test` and GitHub Actions.

### Fixed
- Gemini is retried once after a 5xx or network error; a claim cut at 1,500 characters now shows a warning.

## [1.0.0] - 2026-12-10

### Added
- AI Claim Analyzer (Week 10): Gemini API through a serverless function, JSON response schema, output validation and a human review step.

[2.3.0]: https://github.com/LCTarif/jachai-ai-fake-news-hub/compare/0736f3d...v2.3.0
