#!/usr/bin/env node
/**
 * Import the reviewed public-domain World English Bible into the Tapestry D1 database.
 *
 * Safe by default: downloads and validates the complete source, prints the import
 * summary, and does not write until --apply is supplied.
 *
 * Usage:
 *   node --experimental-strip-types scripts/import-web-to-tapestry-d1.mjs
 *   node scripts/import-web-to-tapestry-d1.mjs --apply
 *
 * Requires CLOUDFLARE_API_TOKEN (and account access) for the --apply step.
 * This script talks only to the Cloudflare D1 database named tapestry-db.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOOKS } from '../packages/scripture/src/books.ts';
import { parseVpl, looksComplete } from '../packages/scripture/src/vpl.ts';
import { validateStarter } from '../packages/scripture/src/starter.ts';
import { TRANSLATIONS } from '../packages/scripture/src/translations.ts';

const translation = TRANSLATIONS.find((item) => item.id === 'engwebp');
if (!translation) throw new Error('The reviewed engwebp translation metadata is missing.');

function quote(value) {
  return value === null || value === undefined ? 'NULL' : "'" + String(value).replace(/'/g, "''") + "'";
}
function batches(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
function insert(table, columns, rows, conflict) {
  if (!rows.length) return '';
  const values = rows.map((row) => '(' + row.map(quote).join(',') + ')').join(',\n');
  return `INSERT INTO ${table} (${columns.join(',')}) VALUES
${values}
ON CONFLICT(${conflict}) DO UPDATE SET ${columns.filter((c) => !conflict.split(',').includes(c)).map((c) => `${c}=excluded.${c}`).join(',') || columns[0] + '=' + columns[0]};`;
}

const response = await fetch('https://ebible.org/Scriptures/engwebp_vpl.zip');
if (!response.ok) throw new Error(`eBible download failed: HTTP ${response.status}`);
const archive = unzipSync(new Uint8Array(await response.arrayBuffer()));
const textFile = Object.entries(archive)
  .filter(([name]) => /\.txt$/i.test(name))
  .sort((a, b) => b[1].length - a[1].length)[0];
if (!textFile) throw new Error('The eBible archive contains no VPL text file.');

const parsed = parseVpl(strFromU8(textFile[1]));
if (!looksComplete(parsed)) {
  throw new Error(`WEB validation failed: ${parsed.books}/66 books, ${parsed.verses.length} verses. Unknown codes: ${parsed.unknownCodes.join(', ') || 'none'}`);
}
const chapterCounts = new Map();
for (const verse of parsed.verses) {
  const key = `${verse.book}:${verse.chapter}`;
  chapterCounts.set(key, Math.max(chapterCounts.get(key) ?? 0, verse.verse));
}
const starterProblems = validateStarter((book, chapter) => chapterCounts.get(`${book}:${chapter}`));
if (starterProblems.length) throw new Error('Starter passage validation failed: ' + JSON.stringify(starterProblems));

console.log(JSON.stringify({
  translation: translation.id,
  name: translation.name,
  books: parsed.books,
  verses: parsed.verses.length,
  chapters: chapterCounts.size,
  starterProblems,
  destination: 'Cloudflare D1: tapestry-db',
  mode: process.argv.includes('--apply') ? 'APPLY' : 'DRY RUN',
}, null, 2));

if (!process.argv.includes('--apply')) {
  console.log('Dry run only. Re-run with --apply to write the validated WEB text to tapestry-db.');
  process.exit(0);
}
if (!process.env.CLOUDFLARE_API_TOKEN) {
  throw new Error('CLOUDFLARE_API_TOKEN is not set. No database changes were made.');
}

const statements = [];
statements.push(insert('translations',
  ['id','name','abbreviation','language','copyright_notice','license_name','license_url','source_url','commercial_use_allowed','enabled','verse_count','imported_at'],
  [[translation.id,translation.name,translation.abbreviation,'en',translation.notice,'Public Domain',translation.licenseUrl,'https://ebible.org/Scriptures/engwebp_vpl.zip',1,1,parsed.verses.length,new Date().toISOString()]],
  'id'));
statements.push(insert('bible_books',
  ['n','code','name','testament','chapters'],
  BOOKS.map((book) => [book.n,book.code,book.name,book.testament,book.chapters]),
  'n'));
statements.push(insert('bible_chapters',
  ['book','chapter','verses'],
  [...chapterCounts].map(([key,count]) => [...key.split(':').map(Number),count]),
  'book,chapter'));
for (const part of batches(parsed.verses, 180)) {
  statements.push(insert('bible_verses',
    ['translation_id','book','chapter','verse','text'],
    part.map((v) => [translation.id,v.book,v.chapter,v.verse,v.text]),
    'translation_id,book,chapter,verse'));
}

const dir = mkdtempSync(join(tmpdir(), 'tapestry-web-d1-'));
try {
  for (let i = 0; i < statements.length; i++) {
    const file = join(dir, `batch-${String(i).padStart(3,'0')}.sql`);
    writeFileSync(file, statements[i] + '\n', 'utf8');
    const result = spawnSync('npx', ['--yes','wrangler@4','d1','execute','tapestry-db','--remote','--yes',`--file=${file}`], {
      stdio: 'inherit',
      env: process.env,
    });
    if (result.status !== 0) throw new Error(`Wrangler D1 import stopped at SQL batch ${i + 1}/${statements.length}; inspect the output before retrying. The import is idempotent.`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('WEB import completed. Verify translations, books, chapters and verses in tapestry-db before enabling the reader.');
