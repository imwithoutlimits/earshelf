# Surgical import rewire — every file that must change

## Earshelf (`apps/earshelf/src/`)

Replace **every** occurrence of:

```ts
from './supabase'
from "../supabase"
from './supabase.ts'
```

with:

```ts
from './api'
from "../api"
```

### Exact files (from repository scan)

| File | Change |
|------|--------|
| `App.tsx` | `import { supabase } from './supabase'` → `import { supabase } from './api'` |
| `semantic.ts` | `from './supabase'` → `from './api'` |
| `serverVoice.ts` | `from './supabase'` → `from './api'` |
| `activitySync.ts` | `from './supabase'` → `from './api'` |
| `importers/index.ts` | dynamic `import('../supabase')` → `import('../api')` |
| `sync.ts` | Remove `import type { Session } from '@supabase/supabase-js'`. Use `AppSession` from `@wells/auth` or local type. Change `from './supabase'` → `from './api'` |
| `push.ts` | `from './supabase'` → `from './api'` |
| `billing.ts` | `from './supabase'` → `from './api'` |
| `components/AiPanel.tsx` | `from '../supabase'` → `from '../api'` |
| `components/VaultsCard.tsx` | `from '../supabase'` → `from '../api'` |
| `components/NaturalVoice.tsx` | `from '../supabase'` → `from '../api'` |
| `components/HelpSheet.tsx` | `from '../supabase'` → `from '../api'` |
| `components/PodcastCard.tsx` | `from '../supabase'` → `from '../api'` |
| `views/Reader.tsx` | `from '../supabase'` → `from '../api'` |
| `views/ResearchWorkspace.tsx` | `from '../supabase'` → `from '../api'` |
| `views/Activity.tsx` | `from '../supabase'` → `from '../api'` |
| `views/Settings.tsx` | `from '../supabase'` → `from '../api'` |
| `views/Search.tsx` | `from '../supabase'` → `from '../api'` |
| `auth.tsx` | Already rewritten in this package (uses `./api`) |
| `supabase.ts` | **Delete** after all imports point at `api.ts` |

Also remove `@supabase/supabase-js` from `apps/earshelf/package.json` dependencies once nothing imports it.

### sync.ts special note

```ts
// REMOVE
import type { Session } from '@supabase/supabase-js';

// REPLACE any Session usage with:
import type { AppSession } from '@wells/auth';
// or keep using the compatibility supabase.auth.getSession() which still works
```

## Tapestry (`apps/tapestry/src/`)

All data imports already go through `./api`. The new `api.ts` in this package provides the same named exports (`api`, `supabase`, `authClient`, `getSession`, …).

**No path changes required** for Tapestry source files.  
Do remove `@supabase/supabase-js` from `apps/tapestry/package.json` when ready.

Confirm these files only import from `./api` or `../api` (they already do):

- `App.tsx`, `audio.ts`, `activity.ts`, `sync.ts`, `data.ts`, `billing.ts`
- `views/activity.tsx`, `passage.tsx`, `wells.tsx`, `profile.tsx`, `search.tsx`

## After rewire

1. Delete `apps/earshelf/src/supabase.ts`.
2. Run a project-wide search for `supabase` and `@supabase` — only the compatibility shim inside `api.ts` and any remaining *data* call sites (which will throw with a clear message) should remain.
3. `npm run typecheck` (or the CI typecheck) will surface any leftover type imports from `@supabase/supabase-js`.
