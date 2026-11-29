#!/usr/bin/env node
/**
 * Copies the [[redirects]] in src/xmit.toml into vercel.json, which is what
 * the live Vercel deploy reads. xmit.toml stays the single place redirects are
 * edited (dedup-documents.mjs writes into it too); everything else in
 * vercel.json is left alone.
 *
 * xmit takes anchored regexes; Vercel takes path-to-regexp sources and matches
 * strictly (`/news` does not match `/news/`). Every xmit rule here is a literal
 * path with an optional `/?` trailing slash, so that is all this converts. It
 * throws on anything else rather than guess.
 *
 *   node scripts/vercel-redirects.mjs          rewrite vercel.json
 *   node scripts/vercel-redirects.mjs --check  exit 1 if vercel.json is stale
 */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const xmitToml = path.join(root, 'src/xmit.toml');
const vercelJson = path.join(root, 'vercel.json');

const str = '"((?:[^"\\\\]|\\\\.)*)"';
const block = new RegExp(
  `^\\[\\[redirects\\]\\]\\s*\\nfrom = ${str}\\s*\\nto = ${str}\\s*\\npermanent = (true|false)`,
  'gm'
);

// WordPress URL families too broad for literal xmit rules. Vercel-only (xmit is
// paused); appended after the xmit literals so any literal wins.
export const patternRedirects = [
  // 2026/03 uploads kept their year/month folder; everything older was flattened.
  {source: '/wp-content/uploads/2026/03/:file', destination: '/assets/documents/2026/03/:file', permanent: true},
  {source: '/wp-content/uploads/:y(\\d{4})/:m(\\d{2})/:file', destination: '/assets/documents/:file', permanent: true},
  {source: '/page/:n(\\d+){/}?', destination: '/blog/', permanent: true},
  {source: '/author/:path*', destination: '/blog/', permanent: true},
  {source: '/tag/:tag/feed{/}?', destination: '/feed.xml', permanent: true},
  {source: '/:slug/:kind(amp|embed|feed){/}?', destination: '/:slug/', permanent: true}
];

export function toSource(from) {
  const m = from.match(/^\^(\/.*?)(\/\?)?\$$/);
  if (!m) throw new Error(`Unsupported xmit redirect pattern: ${from}`);
  const literal = m[1].replace(/\\(.)/g, '$1');
  if (/[\\^$|()[\]{}*+?:]/.test(literal)) throw new Error(`Non-literal xmit redirect: ${from}`);
  return literal + (m[2] ? '{/}?' : '');
}

export function redirectsFromXmit(toml) {
  const out = [...toml.matchAll(block)].map(([, from, to, permanent]) => ({
    source: toSource(JSON.parse(`"${from}"`)),
    destination: JSON.parse(`"${to}"`),
    permanent: permanent === 'true'
  }));
  const expected = (toml.match(/^\[\[redirects\]\]/gm) || []).length;
  if (out.length !== expected) {
    throw new Error(`Parsed ${out.length} of ${expected} [[redirects]] in xmit.toml; keep from/to/permanent on consecutive lines`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(fs.readFileSync(vercelJson, 'utf8'));
  const redirects = [...redirectsFromXmit(fs.readFileSync(xmitToml, 'utf8')), ...patternRedirects];
  const next = JSON.stringify({...config, redirects}, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (next !== fs.readFileSync(vercelJson, 'utf8')) {
      console.error('vercel.json redirects are out of date; run npm run vercel:redirects');
      process.exit(1);
    }
  } else {
    fs.writeFileSync(vercelJson, next);
    console.log(`Wrote ${JSON.parse(next).redirects.length} redirects into vercel.json.`);
  }
}
