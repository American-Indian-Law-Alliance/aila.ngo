import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {patternRedirects, redirectsFromXmit, toSource} from '../scripts/vercel-redirects.mjs';

test('vercel.json carries every xmit.toml redirect (run npm run vercel:redirects)', () => {
  const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
  assert.deepEqual(vercel.redirects, [...redirectsFromXmit(readFileSync('src/xmit.toml', 'utf8')), ...patternRedirects]);
});

test('xmit patterns convert to strict Vercel sources', () => {
  assert.equal(toSource('^/news/?$'), '/news{/}?');
  assert.equal(toSource('^/a/DOD5\\.pdf$'), '/a/DOD5.pdf');
  assert.throws(() => toSource('^/blog/(.*)$'));
});
