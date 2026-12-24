// Records a Bible translation (eng-kjv2006, eng-asv, enggnv) in Deepgram Aura-2 Orion, one MP3 + one verse-timing JSON per chapter,
// and uploads both to an Oracle Object Storage bucket. Safe to stop and run again.
//
// Run from the repo root (after `npm ci`):
//   DEEPGRAM_API_KEY=... BUCKET_PAR_URL=https://.../o/ node --experimental-strip-types scripts/record-bible.mjs eng-asv,enggnv JHN 3
//   ... record-bible.mjs JHN      (one book)
//   ... record-bible.mjs ALL      (whole Bible)
import { mkdir, writeFile, access } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { parseVpl, looksComplete } from '../packages/scripture/src/vpl.ts';
import { BOOKS } from '../packages/scripture/src/index.ts';

const VOICE = 'aura-2-orion-en', BITRATE = 48000;
const { DEEPGRAM_API_KEY: KEY, BUCKET_PAR_URL: PAR } = process.env;
const [list, wanted, onlyChapter] = process.argv.slice(2);
if (!KEY || !PAR || !list || !wanted) throw new Error('Need DEEPGRAM_API_KEY, BUCKET_PAR_URL, translation id(s) and a book code or ALL.');

const codeOf = (n) => BOOKS.find((b) => b.n === n);
const match = (n) => { const b = codeOf(n); return wanted === 'ALL' || Object.values(b).some((v) => String(v).toUpperCase() === wanted.toUpperCase()); };
async function speak(text) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(`https://api.deepgram.com/v1/speak?model=${VOICE}&encoding=mp3&bit_rate=${BITRATE}&mip_opt_out=true`, {
        method: 'POST', headers: { Authorization: `Token ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(60_000),
      });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      const msg = `Deepgram ${r.status}: ${(await r.text()).slice(0, 200)}`;
      if (r.status !== 429 && r.status < 500) throw Object.assign(new Error(msg), { fatal: true });
      throw new Error(msg);
    } catch (e) {
      if (e.fatal || attempt >= 6) throw e;
      await new Promise((ok) => setTimeout(ok, attempt * 3000));
    }
  }
}
async function upload(name, body, type) {
  const r = await fetch(PAR.replace(/\/?$/, '/') + name, { method: 'PUT', headers: { 'Content-Type': type }, body });
  if (!r.ok) throw new Error(`Upload failed ${r.status} for ${name}`);
}

await mkdir('.recorded', { recursive: true });
for (const ID of list.split(',')) {
  const res = await fetch(`https://ebible.org/Scriptures/${ID}_vpl.zip`);
  if (!res.ok) throw new Error(`eBible download failed: ${res.status}`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const txt = Object.entries(files).filter(([n]) => /\.txt$/i.test(n)).sort((a, b) => b[1].length - a[1].length)[0];
  const parsed = parseVpl(strFromU8(txt[1]));
  if (!looksComplete(parsed)) throw new Error('The downloaded Bible looks incomplete.');

  const chapters = new Map();
  for (const v of parsed.verses) {
    if (!match(v.book) || (onlyChapter && v.chapter !== Number(onlyChapter))) continue;
    const key = `${v.book}/${v.chapter}`;
    if (!chapters.has(key)) chapters.set(key, []);
    chapters.get(key).push(v);
  }
  if (!chapters.size) throw new Error(`Nothing matched "${wanted}". Try the full book name, e.g. John.`);
  const chars = [...chapters.values()].flat().reduce((n, v) => n + v.text.length, 0);
  console.log(`${ID}: ${chapters.size} chapter(s), ${chars} characters, about $${(chars / 1000 * 0.03).toFixed(2)}`);

  for (const [key, verses] of chapters) {
    const done = `.recorded/${ID}-${key.replace('/', '-')}`;
    if (await access(done).then(() => true, () => false)) continue;
    const parts = [], timings = [];
    let seconds = 0;
    for (const v of verses.sort((a, b) => a.verse - b.verse)) {
      const audio = await speak(v.text.replace(/[¶\[\]]/g, '').trim());
      timings.push({ verse: v.verse, start: +seconds.toFixed(2) });
      seconds += (audio.length * 8) / BITRATE;
      parts.push(audio);
    }
    const path = `tts/${ID}/orion/${key}`;
    await upload(`${path}.mp3`, Buffer.concat(parts), 'audio/mpeg');
    await upload(`${path}.json`, JSON.stringify({ voice: VOICE, duration: +seconds.toFixed(2), verses: timings }), 'application/json');
    await writeFile(done, '');
    console.log(`saved ${path} (${Math.round(seconds)}s)`);
  }
}
