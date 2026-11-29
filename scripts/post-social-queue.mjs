// Posts due entries from social/*/posts.json to Bluesky and social.lol.
// State lives in social/posted.json so each network posts each entry once.
import { readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";

const ROOT = "social";
const STATE_FILE = path.join(ROOT, "posted.json");
const MAX_LATE_HOURS = 18; // a missed day is skipped rather than double-posted the next morning
const DRY_RUN = process.env.SOCIAL_DRY_RUN === "true";
const NOW = new Date(process.env.SOCIAL_NOW || Date.now());

const { ATP_IDENTIFIER, ATP_APP_PASSWORD, MASTODON_INSTANCE = "https://social.lol", MASTODON_TOKEN } = process.env;

const state = JSON.parse(await readFile(STATE_FILE, "utf8").catch(() => "{}"));

const queue = [];
for (const campaign of await readdir(ROOT, { withFileTypes: true })) {
	if (!campaign.isDirectory()) continue;
	const dir = path.join(ROOT, campaign.name);
	for (const post of JSON.parse(await readFile(path.join(dir, "posts.json"), "utf8"))) {
		// A post has either one `image` + `alt`, or up to four `images` ({ file, alt }) for a carousel.
		const images = (post.images ?? [{ file: post.image, alt: post.alt }]).map((i) => ({ ...i, path: path.join(dir, i.file) }));
		queue.push({ ...post, key: `${campaign.name}/${post.id}`, images });
	}
}

const due = queue.filter((p) => {
	const late = (NOW - new Date(p.at)) / 36e5;
	if (late >= MAX_LATE_HOURS && !(state[p.key]?.bluesky && state[p.key]?.mastodon)) console.warn(`Skipping ${p.key}: ${late.toFixed(1)}h late.`);
	return late >= 0 && late < MAX_LATE_HOURS;
});

// Bluesky needs explicit facets for links, hashtags, and mentions to be clickable.
async function facets(text) {
	const enc = new TextEncoder();
	const byte = (i) => enc.encode(text.slice(0, i)).length;
	const out = [];
	for (const m of text.matchAll(/https?:\/\/[^\s]+[^\s.,;:!?)]/g)) {
		out.push({ index: { byteStart: byte(m.index), byteEnd: byte(m.index + m[0].length) }, features: [{ $type: "app.bsky.richtext.facet#link", uri: m[0] }] });
	}
	for (const m of text.matchAll(/(?<=^|\s)#([A-Za-z]\w*)/g)) {
		out.push({ index: { byteStart: byte(m.index), byteEnd: byte(m.index + m[0].length) }, features: [{ $type: "app.bsky.richtext.facet#tag", tag: m[1] }] });
	}
	for (const m of text.matchAll(/(?<=^|\s)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
		const res = await fetch(`https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${m[1]}`);
		if (!res.ok) { console.log(`::warning::Could not resolve @${m[1]}; posting it as plain text.`); continue; }
		const { did } = await res.json();
		out.push({ index: { byteStart: byte(m.index), byteEnd: byte(m.index + m[0].length) }, features: [{ $type: "app.bsky.richtext.facet#mention", did }] });
	}
	return out;
}

async function json(res, what) {
	const body = await res.json().catch(() => null);
	if (!res.ok) throw new Error(`${what}: ${res.status} ${JSON.stringify(body)}`);
	return body;
}

let bsky;
async function postBluesky(p) {
	if (!bsky) {
		const s = await json(await fetch("https://bsky.social/xrpc/com.atproto.server.createSession", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ identifier: ATP_IDENTIFIER, password: ATP_APP_PASSWORD })
		}), "Bluesky login");
		const pds = s.didDoc?.service?.find((x) => x.id === "#atproto_pds")?.serviceEndpoint || "https://bsky.social";
		bsky = { pds, did: s.did, auth: { Authorization: `Bearer ${s.accessJwt}` } };
	}
	const [width, height] = p.size ?? [1080, 1080];
	const images = [];
	for (const img of p.images) {
		const { blob } = await json(await fetch(`${bsky.pds}/xrpc/com.atproto.repo.uploadBlob`, {
			method: "POST",
			headers: { ...bsky.auth, "Content-Type": "image/jpeg" },
			body: await readFile(img.path)
		}), "Bluesky upload");
		images.push({ image: blob, alt: img.alt, aspectRatio: { width, height } });
	}
	const create = async (text, extra) => json(await fetch(`${bsky.pds}/xrpc/com.atproto.repo.createRecord`, {
		method: "POST",
		headers: { ...bsky.auth, "Content-Type": "application/json" },
		body: JSON.stringify({ repo: bsky.did, collection: "app.bsky.feed.post", record: { $type: "app.bsky.feed.post", text, facets: await facets(text), langs: ["en"], createdAt: new Date().toISOString(), ...extra } })
	}), "Bluesky post");
	const root = await create(p.bluesky, { embed: { $type: "app.bsky.embed.images", images } });
	if (p.blueskyReply) {
		// A failed reply must not fail the post, or the next run would post the root again.
		try {
			const ref = { uri: root.uri, cid: root.cid };
			await create(p.blueskyReply, { reply: { root: ref, parent: ref } });
		} catch (error) {
			console.log(`::warning::Reply to ${p.key} failed: ${error.message}`);
		}
	}
	return `https://bsky.app/profile/${bsky.did}/post/${root.uri.split("/").pop()}`;
}

async function postMastodon(p) {
	const auth = { Authorization: `Bearer ${MASTODON_TOKEN}` };
	const mediaIds = [];
	for (const img of p.images) {
		const form = new FormData();
		form.append("file", new Blob([await readFile(img.path)], { type: "image/jpeg" }), img.file);
		form.append("description", img.alt);
		let media = await json(await fetch(`${MASTODON_INSTANCE}/api/v2/media`, { method: "POST", headers: auth, body: form }), "Mastodon upload");
		for (let i = 0; !media.url && i < 30; i++) {
			await new Promise((r) => setTimeout(r, 2000));
			media = await json(await fetch(`${MASTODON_INSTANCE}/api/v1/media/${media.id}`, { headers: auth }), "Mastodon media poll");
		}
		mediaIds.push(media.id);
	}
	const status = await json(await fetch(`${MASTODON_INSTANCE}/api/v1/statuses`, {
		method: "POST",
		headers: { ...auth, "Content-Type": "application/json", "Idempotency-Key": p.key },
		body: JSON.stringify({ status: p.mastodon, media_ids: mediaIds, visibility: "public", language: "en" })
	}), "Mastodon post");
	return status.url;
}

const networks = {};
if (ATP_IDENTIFIER && ATP_APP_PASSWORD) networks.bluesky = postBluesky;
else console.log("::warning::No Bluesky credentials; skipping Bluesky.");
if (MASTODON_TOKEN) networks.mastodon = postMastodon;
else console.log("::warning::No social.lol token; skipping social.lol.");
let failed = 0;
console.log(`${DRY_RUN ? "DRY RUN: " : ""}${due.length} due entr${due.length === 1 ? "y" : "ies"} at ${NOW.toISOString()}.`);

for (const p of due) {
	state[p.key] ??= {};
	for (const [net, post] of Object.entries(networks)) {
		if (state[p.key][net]) continue;
		if (DRY_RUN) {
			console.log(`Would post ${p.key} to ${net} with ${p.images.length} image(s):\n${p[net]}\n${net === "bluesky" && p.blueskyReply ? `Reply: ${p.blueskyReply}\n` : ""}`);
			continue;
		}
		try {
			state[p.key][net] = await post(p);
			console.log(`Posted ${p.key} to ${net}: ${state[p.key][net]}`);
			await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
		} catch (error) {
			failed++;
			console.error(`Failed ${p.key} on ${net}: ${error.message}`);
		}
	}
}

if (failed) process.exit(1);
