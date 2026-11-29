import assert from 'node:assert/strict';
import {readdir, readFile, stat} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const graphemes = (s) => [...new Intl.Segmenter('en', {granularity: 'grapheme'}).segment(s)].length;
// Mastodon counts every URL as 23 characters.
const mastodonLength = (s) => s.replace(/https?:\/\/\S+/g, 'x'.repeat(23)).length;

for (const campaign of await readdir('social', {withFileTypes: true})) {
  if (!campaign.isDirectory()) continue;
  const dir = path.join('social', campaign.name);
  const posts = JSON.parse(await readFile(path.join(dir, 'posts.json'), 'utf8'));

  test(`${campaign.name}: every post fits Bluesky and social.lol`, async () => {
    assert.equal(new Set(posts.map((p) => p.id)).size, posts.length, 'duplicate id');
    for (const p of posts) {
      assert.match(p.at, /[+-]\d\d:\d\d$/, `${p.id}: at needs a UTC offset`);
      assert.ok(!Number.isNaN(Date.parse(p.at)), `${p.id}: bad at`);
      assert.ok(graphemes(p.bluesky) <= 300, `${p.id}: bluesky is ${graphemes(p.bluesky)} graphemes`);
      if (p.blueskyReply) assert.ok(graphemes(p.blueskyReply) <= 300, `${p.id}: reply too long`);
      assert.ok(mastodonLength(p.mastodon) <= 500, `${p.id}: mastodon is ${mastodonLength(p.mastodon)} chars`);
      const images = p.images ?? [{file: p.image, alt: p.alt}];
      assert.ok(images.length >= 1 && images.length <= 4, `${p.id}: 1-4 images`);
      for (const img of images) {
        assert.match(img.file, /\.jpe?g$/, `${p.id}: the script uploads as image/jpeg`);
        assert.ok((await stat(path.join(dir, img.file))).size <= 1_000_000, `${img.file}: over Bluesky's 1 MB blob limit`);
        assert.ok(img.alt?.trim() && img.alt.length <= 1500, `${img.file}: alt missing or over 1500`);
      }
    }
  });
}
