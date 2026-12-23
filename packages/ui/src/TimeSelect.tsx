import { Select } from './Select.tsx';
const two = (n: number) => String(n).padStart(2, '0');
/** App-styled replacement for <input type="time">. Same value and onChange shape ("HH:MM"). */
export function TimeSelect({ id, value, onChange, disabled, 'aria-label': label = 'Time' }: { id?: string; value: string; onChange: (e: { target: { value: string } }) => void; disabled?: boolean; 'aria-label'?: string; className?: string; style?: unknown }) {
  const [h = '08', m = '00'] = value.split(':');
  const mins = [...new Set([...Array.from({ length: 12 }, (_, i) => two(i * 5)), m])].sort();
  const set = (a: string, b: string) => onChange({ target: { value: `${a}:${b}` } });
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <Select id={id} aria-label={`${label}: hour`} disabled={disabled} value={h} onChange={(e) => set(e.target.value, m)}>{Array.from({ length: 24 }, (_, i) => <option key={i} value={two(i)}>{two(i)}</option>)}</Select>
      <Select aria-label={`${label}: minute`} disabled={disabled} value={m} onChange={(e) => set(h, e.target.value)}>{mins.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
    </span>
  );
}
