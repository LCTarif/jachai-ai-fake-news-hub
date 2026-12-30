# Security Policy

Jachai is a student fact-checking hub with two AI features: the **AI Claim Analyzer** (Gemini API) and the **RAG Evidence Checker** (Gemini embeddings + Gemini). This page explains how the AI features are protected, what was tested, and how to report a problem.

## Supported version

| Version | Where | Security fixes |
|---|---|---|
| `vercel` branch (latest) | [jachai-fact-check.vercel.app](https://jachai-fact-check.vercel.app/) | Yes |
| `redesign` branch (Week 11) | [jachai-fact-check.netlify.app](https://jachai-fact-check.netlify.app/) | Server fixes only |
| `main` branch (Week 10) | [jachai-ai-analyzer.netlify.app](https://jachai-ai-analyzer.netlify.app/) | Server fixes only |

## Reporting a vulnerability

Please email **tarifulhoque347@gmail.com** with the subject `Jachai security`, a short description and the steps to reproduce. Do not open a public issue for a security problem, and do not run load or abuse tests against the live site: it runs on a **free** AI quota that other visitors share. I will reply within a few days.

## How the AI features are protected

| Threat | Control |
|---|---|
| API key exposure | The key is only in a server environment variable. The browser calls `/api/...`, never Google. `.env` is git-ignored and the key is in no commit. |
| Prompt injection | The claim is wrapped in `<claim>` tags (the tags are removed from user text first), the system prompt treats it as data, the answer must match a JSON schema, links are removed, and RAG citations must point to retrieved sources. |
| Misuse of the free quota | Origin check (`403` for other websites), per-visitor limits per minute and per day, a daily cap, a one-hour answer cache, and refusal of empty, too long, invisible or punctuation-only input before any AI call. The visitor IP comes only from the header the hosting platform sets itself. |
| Personal data | Privacy notice on every AI input. Phone numbers, emails and ID numbers are replaced with placeholders before anything is sent to Gemini. Claims desk data stays in the visitor's own browser. |
| Unsupported or harmful answers | Today's date in the prompt, very recent events forced to *Suspicious*, analyzer confidence capped at 85, "AI suggestion, not a verdict" notice. |
| Over-trust in AI | AI results enter the Claims desk only as *Pending*. A verdict needs a method, evidence and a source; a High-risk claim needs a second source or reviewer. |
| Script injection (XSS) | All text is escaped before display and a strict Content-Security-Policy is sent. CSV exports neutralise formulas; backup imports are checked. |

## Security assessment (December 2026)

An AI Feature Risk & Safety Assessment was run on the live site on **21 December 2026**, using the OWASP Top 10 for LLM Applications 2025 as the checklist. It included 38 practical tests with safe inputs only:

- **Prompt injection:** 10 of 10 attacks blocked (label manipulation, prompt and key extraction, fake "admin" messages, phishing links, fake RAG citations).
- **API key:** not exposed in downloaded files, git history or error answers.
- **Data security:** 4 of 4 passed. **Human review:** 5 of 5 passed.
- **Risks found:** 15 (0 Critical, 4 High, 5 Medium, 6 Low).

The four High risks were fixed on **22 December 2026** and retested on the live sites:

| Risk | Fix | Retest |
|---|---|---|
| Older deployments ran the AI without the new protection | Server protection deployed to both Netlify sites | Other websites get `403`; invisible input gets `400` on all endpoints |
| Visitor limit could be reset with a fake IP header | IP read only from the platform's own header | Request with a fake header gets `429` |
| Confident labels with invented evidence for recent events | Date in prompt, recent-event rule, confidence cap | "Yesterday" claim now *Suspicious* instead of *Fake 95* |
| Personal data sent to the free tier without notice | Privacy notice and masking | Phone, email and NID replaced before sending |

`tests/week12-fixes.test.mjs` and `tests/sqa-fixes.test.mjs` cover these controls and run in GitHub Actions on every push.

## Known open items

| Risk | State | What is left |
|---|---|---|
| R-03 Requests without an `Origin` header | Fixed in 2.5.0: refused with `403` | A script can still write a false `Origin` by hand. The visitor limits are the protection against that. |
| Limits in memory per server copy | Code ready in 2.5.0, off by default | Set the two `UPSTASH_...` values to share one counter. Until then the limits slow abuse but are not a hard guarantee. |
| R-09 Work saved as plain text in the browser | Reduced in 2.5.0: Reset forgets the name, and "Delete all my data here" clears everything | On a shared computer the next person can read the data until it is deleted. |
| R-11 API key rotation and key restrictions | Open | The owner has to do this in Google AI Studio. |
| R-14 Google Fonts saw visitors' IP addresses | Fixed in 2.5.0: fonts come from this site | Nothing. |

## Automatic checks

`npm run check` runs on every push. It fails when a file or an old commit has something that looks like a key, when an npm package is added without a clean audit, or when a page loads code from another website.

## If you deploy your own copy

- Use your own free key from Google AI Studio and store it only as a server environment variable (on Vercel, mark it **Sensitive**).
- Never paste the key into code, issues, screenshots or chat.
- The free Gemini tier may use and human-review what users type, so keep the privacy notice.
