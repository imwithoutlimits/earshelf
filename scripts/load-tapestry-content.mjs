// Loads all four reviewed public-domain Bible translations and the 16 starter wells into Tapestry's Cloudflare D1 database.
// Safe to run again. Run from GitHub Actions: "Load Tapestry content".
// Requires CLOUDFLARE_INTERNAL_TOKEN and TAPESTRY_DATA_WORKER_URL; no Supabase credentials are used.
import { importTranslation, seedStarter } from '../services/api/src/tapestry/setup.ts';
import { TRANSLATIONS } from '../packages/scripture/src/index.ts';
import { runWithProduct } from '../services/api/src/cloudflare.ts';

const base = process.env.TAPESTRY_DATA_WORKER_URL;
const token = process.env.CLOUDFLARE_INTERNAL_TOKEN;
if (!base || !token) {
  console.error('Missing TAPESTRY_DATA_WORKER_URL or CLOUDFLARE_INTERNAL_TOKEN. No database changes were made.');
  process.exit(1);
}
const wanted = (process.env.TRANSLATIONS || '').split(',').map((s) => s.trim()).filter(Boolean);
const ids = wanted.length ? wanted : TRANSLATIONS.map((t) => t.id);
const unknown = ids.filter((id) => !TRANSLATIONS.some((t) => t.id === id));
if (unknown.length) {
  console.error(`Unknown or unreviewed translation IDs: ${unknown.join(', ')}`);
  process.exit(1);
}

const exitCode = await runWithProduct('tapestry', async () => {
  console.log('Destination: Tapestry Cloudflare D1 through its private Worker bridge.');
  console.log('Starter wells loaded:', JSON.stringify(await seedStarter()));
  let failed = 0;
  for (const id of ids) {
    try {
      const result = await importTranslation(id, true);
      console.log(`Loaded ${id}: ${result.verses.toLocaleString()} verses, ${result.books} books, enabled=${result.enabled}.`);
      if (result.starterProblems.length) {
        console.log(`  ${result.starterProblems.length} starter references need review:`);
        for (const problem of result.starterProblems.slice(0, 12)) console.log('   -', problem);
      } else console.log('  Every starter passage exists in this translation.');
    } catch (error) {
      failed++;
      console.error(`FAILED ${id}: ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(failed ? `Completed with ${failed} translation problem(s); successful imports remain available.` : 'All requested translations loaded.');
  return failed ? 1 : 0;
});
process.exit(exitCode);
