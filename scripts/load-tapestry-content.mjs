// Loads Tapestry's Scripture translations and the 16 starter wells into the Tapestry D1 database.
// Safe to run again. Run it from GitHub: Actions tab, "Load Tapestry content", Run workflow.
// It writes through the Tapestry Worker's private D1 bridge, so it needs the repository
// secrets CLOUDFLARE_INTERNAL_TOKEN (the same INTERNAL_API_SECRET set on the Tapestry Worker).
import { importTranslation, seedStarter } from '../services/api/src/tapestry/setup.ts';
import { DEFAULT_TRANSLATION } from '../packages/scripture/src/index.ts';
import { runWithProduct } from '../services/api/src/cloudflare.ts';

for (const k of ['CLOUDFLARE_INTERNAL_TOKEN', 'TAPESTRY_DATA_WORKER_URL']) {
  if (!process.env[k]) { console.error(`Missing ${k}. Add it in GitHub: Settings, Secrets and variables, Actions, New repository secret (or set it in the workflow env).`); process.exit(1); }
}
const wanted = (process.env.TRANSLATIONS || '').split(',').map((s) => s.trim()).filter(Boolean);
// Only the default translation unless asked: every extra translation uses database space, and the free plan allows 500 MB.
const ids = wanted.length ? wanted : [DEFAULT_TRANSLATION];

// The D1 bridge picks the product database from AsyncLocalStorage, and its default
// is 'earshelf'. Run the whole seed inside runWithProduct('tapestry') so Scripture
// and starter wells land in tapestry-db, not earshelf-db.
await runWithProduct('tapestry', async () => {
  console.log('Starter wells loaded:', JSON.stringify(await seedStarter()));
  let failed = 0;
  for (const id of ids) {
    try {
      const r = await importTranslation(id, true);
      console.log(`Loaded ${id}: ${r.verses} verses, enabled=${r.enabled}.`);
      if (r.starterProblems.length) { console.log(`  ${r.starterProblems.length} starter passages differ in this translation:`); for (const p of r.starterProblems.slice(0, 12)) console.log('   -', p); }
      else console.log('  Every starter passage exists in this translation.');
    } catch (e) { failed++; console.error(`FAILED ${id}: ${e instanceof Error ? e.message : e}`); }
  }
  console.log(failed ? `Done with ${failed} problem(s). The others loaded.` : 'Done.');
  process.exit(failed ? 1 : 0);
});
