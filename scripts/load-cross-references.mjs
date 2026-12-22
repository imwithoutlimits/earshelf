// Loads the OpenBible.info cross-reference dataset (CC BY 4.0) into Tapestry's Cloudflare D1 database.
// Run from GitHub Actions: "Load cross-references". Dry-run first; no writes happen unless DRY_RUN is false.
// Uses the private Tapestry Worker bridge, never Supabase or a public database endpoint.
import { unzipSync, strFromU8 } from 'fflate';
import { CROSSREF_ZIP_URL, looksRight, parseCrossRefFile } from '../packages/scripture/src/index.ts';

const base = (process.env.TAPESTRY_DATA_WORKER_URL || 'https://tapestry-api.buildingsaasapps.workers.dev').replace(/\/$/, '');
const token = process.env.CLOUDFLARE_INTERNAL_TOKEN || '';
const dry = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const requestedMinVotes = Number(process.env.MIN_VOTES ?? 5);
if (!Number.isInteger(requestedMinVotes) || requestedMinVotes < 5) throw new Error('MIN_VOTES must be an integer of at least 5 to match the D1 table constraint.');
const minVotes = requestedMinVotes;

async function request(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), 'X-Internal-Token': token, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Tapestry D1 bridge ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response.status === 204 ? null : response.json().catch(() => null);
}
async function upsert(rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    await request('/internal/v1/db/cross_references?on_conflict=from_ref,to_ref', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(batch),
    });
    const done = Math.min(i + batch.length, rows.length);
    if (done % 10000 < 500 || done === rows.length) console.log(`Loaded ${done.toLocaleString()} of ${rows.length.toLocaleString()} cross-references`);
  }
}

console.log(`Downloading ${CROSSREF_ZIP_URL} ...`);
const res = await fetch(CROSSREF_ZIP_URL);
if (!res.ok) throw new Error(`OpenBible.info download failed: HTTP ${res.status}`);
const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
const name = Object.keys(files).find((n) => /cross[-_]references\.txt$/i.test(n)) ?? Object.keys(files).find((n) => n.endsWith('.txt'));
if (!name) throw new Error(`No text file found in archive. Contents: ${Object.keys(files).join(', ')}`);

const parsed = parseCrossRefFile(strFromU8(files[name]), { minVotes });
console.log(`Read ${parsed.dataLines.toLocaleString()} data lines; understood ${(parsed.dataLines - parsed.skipped).toLocaleString()}, skipped ${parsed.skipped.toLocaleString()}, retaining ${parsed.rows.length.toLocaleString()} pairs (minimum votes: ${minVotes}).`);
if (!looksRight(parsed)) throw new Error('The archive did not pass the completeness/format guard. Nothing was written.');
console.log('Sample:', JSON.stringify(parsed.rows.slice(0, 3)));
console.log('Destination: Cloudflare D1 via the private Tapestry Worker bridge.');
if (dry) {
  console.log('DRY RUN: validation passed. No database changes were made. Set DRY_RUN=false to import.');
  process.exit(0);
}
if (!token) throw new Error('CLOUDFLARE_INTERNAL_TOKEN is missing. No database changes were made.');
await request('/internal/v1/db/cross_references?limit=1');
await upsert(parsed.rows.map((r) => ({ from_ref: r.from, to_ref: r.to, votes: r.votes })));
console.log('Cross-reference import completed. Existing rows were safely upserted; no user data was changed.');
