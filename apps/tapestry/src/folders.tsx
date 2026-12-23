import { useLiveQuery } from 'dexie-react-hooks';
import { getSetting, setSetting } from './db';
import { skinStyle } from './skins';

export interface Folders { list: Array<{ id: string; name: string; skin?: string }>; of: Record<string, string>; otherSkin?: string }
const EMPTY: Folders = { list: [], of: {} };
const load = () => getSetting<Folders>('noteFolders', EMPTY);
export const useFolders = () => useLiveQuery(load, [], EMPTY);
export const saveFolders = async (change: (f: Folders) => Folders) => setSetting('noteFolders', change(await load()));
export const fileNote = (noteId: string, folderId: string) => saveFolders((f) => ({ ...f, of: { ...f.of, [noteId]: folderId } }));
export const allFolders = (f: Folders) => [...f.list, { id: 'other', name: 'Other', skin: f.otherSkin }];

export function FolderTags({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const f = useFolders();
  return (
    <div role="group" aria-label="Folder" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' }}>
      {allFolders(f).map((x) => <button key={x.id} type="button" className="chip" aria-pressed={value === x.id} onClick={() => onChange(x.id)}
        style={{ ...skinStyle(x.skin), minHeight: 36, padding: '6px 14px', borderRadius: 99, fontWeight: value === x.id ? 700 : 400, border: value === x.id ? '2px solid var(--acc)' : '1px solid var(--line)' }}>{value === x.id ? '✓ ' : ''}{x.name}</button>)}
    </div>
  );
}
