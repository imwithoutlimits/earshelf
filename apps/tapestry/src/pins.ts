import { useLiveQuery } from 'dexie-react-hooks';
import { getSetting, setSetting } from './db';

/** Wells the person pinned, in the order they pinned them. Pinned wells are listed at the bottom of Home and first in Wells. */
export function usePinned(): { pinned: string[]; isPinned: (id: string) => boolean; toggle: (id: string) => void } {
  const raw = useLiveQuery(() => getSetting<string[]>('pinnedWells', []), [], [] as string[]);
  const pinned = Array.isArray(raw) ? raw : [];
  return { pinned, isPinned: (id) => pinned.includes(id), toggle: (id) => void setSetting('pinnedWells', pinned.includes(id) ? pinned.filter((x) => x !== id) : [...pinned, id]) };
}
