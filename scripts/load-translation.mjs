// Loads eBible.org VPL translations into Tapestry D1.
// Mirrors scripts/load-original-languages.mjs: same bridge, batch 100, DRY_RUN, MAX_NEW_ROWS, resume-from-missing.
// eBible files are .zip — unzip in the Action before running (see workflow note below).
import { parseVpl, looksComplete } from '../packages/scripture/src/vpl.ts';
import { TRANSLATIONS, translationById } from '../packages/scripture/src/translations.ts';
import { BOOKS } from '../packages/scripture/src/books.ts';

const base = (process.env.TAPESTRY_DATA_WORKER_URL || 'https://tapestry-api.buildingsaasapps.workers.dev').replace(/\/$/, '');
const token = process.env.CLOUDFLARE_INTERNAL_TOKEN || '';
const dry = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';
const wantedIds = (process.env.TRANSLATIONS || 'engylt,engBBE,engdarby,enggnv,engwebu').split(',').map(s => s.trim()).filter(Boolean);
const wanted = wantedIds.map(id => translationById(id)).filter(Boolean);
if (!wanted.length) throw new Error('TRANSLATIONS must contain at least one known id.');

// book number (from vpl.ts) -> 3-letter code (GEN, PSA, JHN...) to match original.ts ref format "GEN.1.1"
const codeByNumber = new Map(BOOKS.map(b => [b.n, b.code]));
const toRef = (v) => `${codeByNumber.get(v.book)}.${v.chapter}.${v.verse}`;

async function bridge(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), 'X-Internal-Token': token, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Tapestry D1 bridge ${path}: HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  return response.status === 204 ? null : response.json().catch(() => null);
}
async function existingRefs(translationId) {
  const rows = await bridge(`/internal/v1/db/translation_verses?translation_id=eq.${translationId}&select=ref&limit=50000`);
  if (!Array.isArray(rows)) throw new Error(`Could not inspect existing ${translationId} rows; refusing to write.`);
  return new Set(rows.map(r => r.ref).filter(r => typeof r === 'string'));
}
async function saveVerses(verses, translationId, existing, remainingBudget) {
  const missing = verses.filter(v => !existing.has(v.ref));
  console.log(`  ${translationId}: ${existing.size.toLocaleString()} already present; ${missing.length.toLocaleString()} new verses to insert.`);
  if (missing.length > remainingBudget) throw new Error(`This import needs ${missing.length} new rows, but only ${remainingBudget} remain. Split across days.`);
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100).map(v => ({ ref: v.ref, translation_id: translationId, text: v.text }));
    await bridge('/internal/v1/db/translation_verses?on_conflict=translation_id,ref', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(batch),
    });
    const done = Math.min(i + batch.length, missing.length);
    if (done % 2000 < 100 || done === missing.length) console.log(`  ${translationId}: inserted ${done.toLocaleString()} of ${missing.length.toLocaleString()}`);
  }
  return missing.length;
}

const maxNewRows = Number(process.env.MAX_NEW_ROWS || 80000);
if (!Number.isInteger(maxNewRows) || maxNewRows < 1 || maxNewRows > 90000) throw new Error('MAX_NEW_ROWS must be between 1 and 90,000.');
let newRowsWritten = 0, failedAny = false, loadedAny = false;

for (const meta of wanted) {
  // In GH Action: file is already unzipped to /tmp/<id>.txt
  // Local dev: pass VPL_TEXT_PATH=/tmp/engylt.txt
  const fs = await import('node:fs');
  const path = process.env.VPL_TEXT_PATH || `/tmp/${meta.id}.txt`;
  const source = fs.readFileSync(path, 'utf8');
  const result = parseVpl(source);
  console.log(`${meta.abbreviation}: ${result.verses.length.toLocaleString()} verses, ${result.books} books, skipped ${result.skipped.length}, unknownCodes: ${result.unknownCodes.join(',') || 'none'}`);
  if (!looksComplete(result)) { console.error(`${meta.abbreviation}: looksComplete failed. Nothing imported.`); failedAny = true; continue; }
  const verses = result.verses.map(v => ({ ref: toRef(v), text: v.text }));
  if (!token) throw new Error('CLOUDFLARE_INTERNAL_TOKEN missing. No writes made.');
  const existing = await existingRefs(meta.id);
  const missingCount = verses.filter(v => !existing.has(v.ref)).length;
  console.log(`${meta.abbreviation}: ${existing.size.toLocaleString()} existing; ${missingCount.toLocaleString()} new required.`);
  if (dry) { console.log(`${meta.abbreviation}: dry run passed; nothing written.`); loadedAny = true; continue; }
  const inserted = await saveVerses(verses, meta.id, existing, maxNewRows - newRowsWritten);
  newRowsWritten += inserted;
  console.log(`${meta.abbreviation}: ${meta.notice}`);
  loadedAny = true;
}
console.log(`Attribution: ${wanted.map(t => t.notice).join(' | ')}`);
if (dry) console.log('DRY RUN: validation only.');
if (failedAny || !loadedAny) process.exit(1);
