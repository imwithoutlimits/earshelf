// Loads Strong's lexicon entries into WellsGem D1.
// Run from GitHub Actions: "Load Lexicons". Dry-run first; no writes unless DRY_RUN is false.
// Mirrors scripts/load-original-languages.mjs: same bridge, batch 100, MAX_NEW_ROWS, resume-from-missing.
// Sources are downloaded directly from OpenScriptures and are not copied into this repo.
import { LEXICON_CREDIT, LEXICON_HE_URL, LEXICON_GR_URL, parseLexiconJson, looksRightLexicon, approxBytesLexicon } from '../packages/scripture/src/lexicon.ts';

const base = (process.env.TAPESTRY_DATA_WORKER_URL || 'https://tapestry-api.buildingsaasapps.workers.dev').replace(/\/$/, '');
const token = process.env.CLOUDFLARE_INTERNAL_TOKEN || '';
const dry = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const wanted = (process.env.LANGS || 'he,gr').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const allowed = new Set(['he', 'gr']);
if (!wanted.length || wanted.some(l => !allowed.has(l))) throw new Error('LANGS must contain he, gr, or both.');

async function bridge(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), 'X-Internal-Token': token, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`WellsGem D1 bridge ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response.status === 204 ? null : response.json().catch(() => null);
}

async function existingStrongs(lang) {
  const rows = await bridge(`/internal/v1/db/lexicon_entries?lang=eq.${lang}&select=strongs&limit=50000`);
  if (!Array.isArray(rows)) throw new Error(`Could not inspect existing ${lang} lexicon rows; refusing to write.`);
  return new Set(rows.map(r => r.strongs).filter(s => typeof s === 'string'));
}

async function saveEntries(entries, lang, existing, remainingBudget) {
  const missing = entries.filter(e => !existing.has(e.strongs));
  console.log(`  ${lang}: ${existing.size.toLocaleString()} already present; ${missing.length.toLocaleString()} new entries to insert.`);
  if (missing.length > remainingBudget) throw new Error(`This import needs ${missing.length} new rows, but only ${remainingBudget} remain. Split across days.`);
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    await bridge('/internal/v1/db/lexicon_entries?on_conflict=strongs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(batch),
    });
    const done = Math.min(i + batch.length, missing.length);
    if (done % 2000 < 100 || done === missing.length) console.log(`  ${lang}: inserted ${done.toLocaleString()} of ${missing.length.toLocaleString()}`);
  }
  return missing.length;
}

const maxNewRows = Number(process.env.MAX_NEW_ROWS || 20000);
if (!Number.isInteger(maxNewRows) || maxNewRows < 1 || maxNewRows > 90000) throw new Error('MAX_NEW_ROWS must be between 1 and 90,000.');
let newRowsWritten = 0, failedAny = false, loadedAny = false;

const SOURCES = {
  he: process.env.LEXICON_HE_URL || LEXICON_HE_URL,
  gr: process.env.LEXICON_GR_URL || LEXICON_GR_URL,
};

for (const lang of wanted) {
  const label = lang === 'he' ? 'Hebrew lexicon' : 'Greek lexicon';
  console.log(`${label}: downloading ${SOURCES[lang]} ...`);
  const res = await fetch(SOURCES[lang], { headers: { 'User-Agent': 'EarShelf-WellsGem-Scripture-Loader' } });
  if (!res.ok) { console.error(`${label}: download failed HTTP ${res.status}`); failedAny = true; continue; }
  const source = await res.text();
  const entries = parseLexiconJson(source, lang);
  console.log(`${label}: ${entries.length.toLocaleString()} entries; ~${(approxBytesLexicon(entries)/1048576).toFixed(2)} MB`);
  if (entries.length) console.log('  Sample:', JSON.stringify(entries[0]));
  if (!looksRightLexicon(entries, lang)) { console.error(`${label}: completeness guard failed. Nothing imported.`); failedAny = true; continue; }
  if (!token) throw new Error('CLOUDFLARE_INTERNAL_TOKEN missing. No writes made.');
  const existing = await existingStrongs(lang);
  const missingCount = entries.filter(e => !existing.has(e.strongs)).length;
  console.log(`${label}: ${existing.size.toLocaleString()} existing; ${missingCount.toLocaleString()} new required.`);
  if (dry) { console.log(`${label}: dry run passed; nothing written.`); loadedAny = true; continue; }
  const inserted = await saveEntries(entries, lang, existing, maxNewRows - newRowsWritten);
  newRowsWritten += inserted;
  console.log(`${label}: import completed; ${inserted.toLocaleString()} rows inserted.`);
  loadedAny = true;
}
console.log(`Attribution: ${LEXICON_CREDIT}`);
if (dry) console.log('DRY RUN: validation only.');
if (failedAny || !loadedAny) process.exit(1);
