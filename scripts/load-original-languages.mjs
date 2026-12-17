// Loads STEPBible's Hebrew (TAHOT) and Greek (TAGNT) word data (CC BY 4.0) into Tapestry's Cloudflare D1 database.
// Run from GitHub Actions: "Load Hebrew and Greek". Dry-run first; no writes happen unless DRY_RUN is false.
// The source files are downloaded directly from STEPBible-Data and are not copied into this repository.
// Uses the private Tapestry Worker bridge, never Supabase or a public database endpoint.
import {
  STEP_CREDIT, STEP_DIR_API, approxBytes, groupByVerse, looksRightOriginal, parseStepFile,
} from '../packages/scripture/src/index.ts';

const base = (process.env.TAPESTRY_DATA_WORKER_URL || 'https://tapestry-api.buildingsaasapps.workers.dev').replace(/\/$/, '');
const token = process.env.CLOUDFLARE_INTERNAL_TOKEN || '';
const dry = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const wanted = (process.env.LANGS || 'he,gr').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const allowed = new Set(['he', 'gr']);
if (!wanted.length || wanted.some((lang) => !allowed.has(lang))) throw new Error('LANGS must contain he, gr, or both.');

async function bridge(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), 'X-Internal-Token': token, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Tapestry D1 bridge ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response.status === 204 ? null : response.json().catch(() => null);
}
async function existingRefs(lang) {
  const rows = await bridge(`/internal/v1/db/original_verses?lang=eq.${lang}&select=ref&limit=50000`);
  if (!Array.isArray(rows)) throw new Error(`Could not inspect existing ${lang} rows; refusing to write.`);
  return new Set(rows.map((row) => row.ref).filter((ref) => typeof ref === 'string'));
}
async function saveVerses(verses, lang, existing, remainingBudget) {
  const missing = verses.filter((v) => !existing.has(v.ref));
  console.log(`  ${lang}: ${existing.size.toLocaleString()} already present; ${missing.length.toLocaleString()} new verses to insert.`);
  if (missing.length > remainingBudget) throw new Error(`This import needs ${missing.length} new rows, but only ${remainingBudget} rows remain in this workflow's safety budget. Split the import across quota-reset days.`);
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100).map((v) => ({ ref: v.ref, lang, words: v.words }));
    await bridge('/internal/v1/db/original_verses?on_conflict=ref', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(batch),
    });
    const done = Math.min(i + batch.length, missing.length);
    if (done % 2000 < 100 || done === missing.length) console.log(`  ${lang}: inserted ${done.toLocaleString()} of ${missing.length.toLocaleString()} missing verses`);
  }
  return missing.length;
}

const headers = {
  'User-Agent': 'EarShelf-Tapestry-Scripture-Loader',
  Accept: 'application/vnd.github+json',
  ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
};
console.log('Listing STEPBible-Data files ...');
const listing = await fetch(STEP_DIR_API, { headers });
if (!listing.ok) throw new Error(`Could not list STEPBible files: HTTP ${listing.status}`);
const files = (await listing.json()).filter((f) => f.type === 'file' && /\.txt$/i.test(f.name) && f.download_url);
console.log(`Found ${files.length} text files in the original-language source directory.`);

const sources = {
  he: files.filter((f) => /^TAHOT/i.test(f.name)),
  gr: files.filter((f) => /^TAGNT/i.test(f.name)),
};
let loadedAny = false;
let failedAny = false;
const maxNewRows = Number(process.env.MAX_NEW_ROWS || 80000);
if (!Number.isInteger(maxNewRows) || maxNewRows < 1 || maxNewRows > 90000) throw new Error('MAX_NEW_ROWS must be between 1 and 90,000.');
let newRowsWritten = 0;

for (const lang of wanted) {
  const label = lang === 'he' ? 'Hebrew Old Testament' : 'Greek New Testament';
  const list = sources[lang];
  if (!list.length) {
    console.error(`${label}: no source files were found.`);
    failedAny = true;
    continue;
  }
  let rows = [];
  for (const file of list) {
    const response = await fetch(file.download_url, { headers: { 'User-Agent': headers['User-Agent'] } });
    if (!response.ok) {
      console.error(`${label}: download failed for ${file.name}: HTTP ${response.status}`);
      failedAny = true;
      continue;
    }
    const source = await response.text();
    const parsed = parseStepFile(source, lang);
    console.log(`${label}: ${file.name}: ${(source.length / 1048576).toFixed(1)} MB, ${parsed.length.toLocaleString()} words parsed.`);
    rows = rows.concat(parsed);
  }
  const verses = groupByVerse(rows, lang);
  const mb = approxBytes(verses) / 1048576;
  console.log(`${label}: ${rows.length.toLocaleString()} words in ${verses.length.toLocaleString()} verses; approximately ${mb.toFixed(1)} MB before database overhead.`);
  if (verses.length) console.log('  Sample:', JSON.stringify(verses[0]));
  if (!looksRightOriginal(verses, lang)) {
    console.error(`${label}: completeness guard failed. Nothing was imported for this language.`);
    failedAny = true;
    continue;
  }
  if (!token) throw new Error('CLOUDFLARE_INTERNAL_TOKEN is missing. No database changes were made.');
  // Read-only preflight also runs in dry-run mode, so the estimate reflects rows
  // that are genuinely missing rather than counting already-imported verses again.
  const existing = await existingRefs(lang);
  const missingCount = verses.filter((v) => !existing.has(v.ref)).length;
  console.log(`${label}: ${existing.size.toLocaleString()} existing; ${missingCount.toLocaleString()} new rows required.`);
  if (dry) {
    console.log(`${label}: dry run passed; nothing written. A real run will resume from missing verses only.`);
    loadedAny = true;
    continue;
  }
  const inserted = await saveVerses(verses, lang, existing, maxNewRows - newRowsWritten);
  newRowsWritten += inserted;
  console.log(`${label}: import completed; ${inserted.toLocaleString()} rows inserted and existing rows left untouched. Workflow total: ${newRowsWritten.toLocaleString()}.`);
  loadedAny = true;
}
console.log(`Attribution: ${STEP_CREDIT}`);
if (dry) console.log('DRY RUN: validation only. No database changes were made.');
if (failedAny || !loadedAny) process.exit(1);
