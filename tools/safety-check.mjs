/**
 * Safety check for the repository. Run: npm run check   (add --history to read every old commit too)
 *
 * 1. Secrets: no API key, token, private key or .env file in the tracked files or, with --history, in any old commit.
 * 2. Packages: the site uses no npm package. If one is added, a lock file is required and `npm audit` must be clean.
 * 3. Outside code: the pages load no script, style, font or picture from another website, and the two header files agree.
 *
 * It never prints a secret, only the kind, the file and the line. Exit code 1 when something is found.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SECRETS = [
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Google AI Studio key', /\bAQ\.[0-9A-Za-z_-]{30,}/],
  ['Google OAuth secret', /GOCSPX-[0-9A-Za-z_-]{20,}/],
  ['GitHub token', /\b(?:gh[pousr]_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{50,})/],
  ['OpenAI or Anthropic key', /\bsk-(?:ant-|proj-)?[0-9A-Za-z_-]{32,}/],
  ['Vercel token', /\bvc[pkrai]_[0-9A-Za-z]{24,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['Signed token (JWT)', /\beyJ[0-9A-Za-z_-]{15,}\.eyJ[0-9A-Za-z_-]{15,}\.[0-9A-Za-z_-]{20,}/],
  ['Value written after a secret name', /\b(?:GEMINI_API_KEY|UPSTASH_REDIS_REST_TOKEN|KV_REST_API_TOKEN)\s*=\s*["']?(?!your|paste|xxx|invalid|test|\.\.\.|<)[0-9A-Za-z_-]{20,}/i],
];
// The tests use made-up keys. A made-up key must say so itself with one of these words.
const MADE_UP = /wrong|fake|mock|dummy|invalid|example/i;
/** The kinds of secret in one line of text. */
export const secretsIn = (line) => SECRETS.filter(([, re]) => [...line.matchAll(new RegExp(re, `g${re.flags}`))].some((m) => !MADE_UP.test(m[0]))).map(([kind]) => kind);

const TEXT = /\.(?:m?js|json|md|html|css|csv|txt|ya?ml|toml|svg|example)$|(?:^|\/)[^.]*$|_headers$/;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 30 });

export function checkFiles() {
  const problems = [];
  for (const f of git('ls-files', '-z').split('\0').filter(Boolean)) {
    if (/(?:^|\/)\.env(?!\.example$)/.test(f) || /(?:keys?|secrets?)\.txt$/i.test(f)) problems.push(`secret file tracked: ${f}`);
    if (!TEXT.test(f) || !existsSync(f)) continue;
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => secretsIn(line).forEach((kind) => problems.push(`${kind}: ${f}:${i + 1}`)));
  }
  return problems;
}

export function checkHistory() {
  const problems = new Set(); let commit = '', file = '';
  for (const line of git('log', '--all', '-p', '--no-color', '--no-textconv', '--unified=0', '--format=commit %h').split('\n')) {
    if (line.startsWith('commit ')) commit = line.slice(7);
    else if (line.startsWith('+++ ')) { file = line.slice(6).trim(); if (/(?:^|\/)\.env(?!\.example$)/.test(file)) problems.add(`secret file in commit ${commit}: ${file}`); }
    else if (line[0] === '+') secretsIn(line).forEach((kind) => problems.add(`${kind}: commit ${commit}, ${file}`));
  }
  return [...problems];
}

export function checkPackages() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies });
  if (!names.length) return [];
  if (!existsSync('package-lock.json')) return [`${names.length} packages without package-lock.json`];
  const r = spawnSync('npm', ['audit', '--audit-level=moderate'], { encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status ? [`npm audit found a problem:\n${r.stdout}`] : [];
}

export function checkOutsideCode() {
  const problems = [];
  for (const f of ['site/index.html', 'site/404.html'].filter(existsSync)) {
    const html = readFileSync(f, 'utf8');
    for (const m of html.matchAll(/<(?:script|img|iframe|source)\b[^>]*\bsrc=["']((?:https?:)?\/\/[^"']+)|<link\b(?=[^>]*rel=["'](?:stylesheet|preload|preconnect|modulepreload))[^>]*href=["']((?:https?:)?\/\/[^"']+)/gi)) problems.push(`outside file in ${f}: ${m[1] || m[2]}`);
  }
  for (const f of git('ls-files', 'site/css').split('\n').filter(Boolean)) if (/(?:@import|url\()\s*["']?(?:https?:)?\/\//i.test(readFileSync(f, 'utf8'))) problems.push(`outside file in ${f}`);
  const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')).headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')?.value;
  const netlify = readFileSync('site/_headers', 'utf8').match(/Content-Security-Policy:\s*(.+)/)?.[1].trim();
  if (!vercel || vercel !== netlify) problems.push('the Content-Security-Policy in vercel.json and site/_headers is missing or different');
  if (/https?:/.test(vercel || '')) problems.push('the Content-Security-Policy allows another website');
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const parts = [['Secrets in files', checkFiles], ['Packages', checkPackages], ['Outside code', checkOutsideCode]];
  if (process.argv.includes('--history')) parts.push(['Secrets in old commits', checkHistory]);
  let bad = 0;
  for (const [name, run] of parts) {
    const p = run(); bad += p.length;
    console.log(`${p.length ? 'FAIL' : 'PASS'} ${name}${p.length ? '' : ': nothing found'}`); p.forEach((x) => console.log(`  - ${x}`));
  }
  process.exit(bad ? 1 : 0);
}
