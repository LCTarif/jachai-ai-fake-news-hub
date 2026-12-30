/**
 * Local test server for Jachai + the AI Claim Analyzer (no extra installs).
 * Serves ./site with the same security headers as Netlify and runs the
 * Netlify Functions at /api/analyze-claim and /api/rag-check. Reads the key from ./.env.
 *
 * Run:  node dev-server.mjs   then open http://127.0.0.1:8888
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
const { default: analyzeClaim } = await import('./netlify/functions/analyze-claim.mjs');
const { default: ragCheck } = await import('./netlify/functions/rag-check.mjs');
const API = { '/api/analyze-claim': analyzeClaim, '/.netlify/functions/analyze-claim': analyzeClaim, '/api/rag-check': ragCheck, '/.netlify/functions/rag-check': ragCheck };

const SITE = resolve(ROOT, 'site');
const PORT = Number(process.env.PORT || 8888);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

// Same headers as site/_headers (parsed once), so local tests match production.
const headerLines = (await readFile(join(SITE, '_headers'), 'utf8')).split(/\r?\n/).filter((l) => /^\s+\S+:/.test(l));
const SEC_HEADERS = Object.fromEntries(headerLines.map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (API[url.pathname]) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const response = await API[url.pathname](request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
    console.log(new Date().toISOString(), req.method, url.pathname, response.status);
    return;
  }
  let file = normalize(join(SITE, decodeURIComponent(url.pathname)));
  if (!file.startsWith(SITE) || url.pathname.includes('_headers')) { res.writeHead(404).end('Not found'); return; }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', ...SEC_HEADERS });
    res.end(data);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Jachai dev server: http://127.0.0.1:${PORT}  (API key ${process.env.GEMINI_API_KEY ? 'loaded from .env' : 'MISSING: add it to .env'})`);
});
