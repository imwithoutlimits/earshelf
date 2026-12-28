import { TimeSelect } from '@wells/ui';
import { REMINDER_COPY, REMINDER_CATEGORIES, type ReminderCategory, type ReminderPrefs } from '@wells/core';
import { deviceZone, saveReminderPrefs, useReminderPrefs } from '../reminders';
import { Select } from '@wells/ui';
const LABEL: Record<ReminderCategory, [string, string]> = {
  daily: ['Daily Scripture', 'A quiet moment with Scripture.'],
  journey: ['Journey step', 'The next step of a journey you are on.'],
  memorize: ['Memorisation review', 'Only when something is ready to review.'],
  weekly: ['Weekly reflection', 'A moment to look back on the week.'],
};
const PRESETS: Array<[string, string]> = [['0123456', 'Every day'], ['12345', 'Weekdays'], ['06', 'Weekends'], ...['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'].map((n, i): [string, string] => [String(i), n])];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Reminders you choose: what, when, which days, quiet hours and a daily cap. All off until you turn them on. They appear on Home when you open the app. */
export function RemindersCard() {
  const p = useReminderPrefs();
  const save = (next: ReminderPrefs) => void saveReminderPrefs({ ...next, tz: next.tz === 'UTC' ? deviceZone() : next.tz });
  const setCat = (c: ReminderCategory, patch: Partial<ReminderPrefs['categories'][ReminderCategory]>) => save({ ...p, categories: { ...p.categories, [c]: { ...p.categories[c], ...patch } } });
  const anyOn = REMINDER_CATEGORIES.some((c) => p.categories[c].enabled);
  return (
    <div className="reminders-card-body">
      <p className="mut sm" style={{ marginTop: 4 }}>Gentle, and only the ones you choose. They show on Home when you open the app. Phone notifications are not switched on yet.</p>
      {REMINDER_CATEGORIES.map((c) => {
        const x = p.categories[c];
        return (
          <div key={c} style={{ marginTop: 14 }}>
            <label className="row between" style={{ gap: 12 }}>
              <span><span className="b" style={{ fontSize: 15 }}>{LABEL[c][0]}</span><span className="sm mut" style={{ display: 'block' }}>{LABEL[c][1]}</span></span>
              <input type="checkbox" checked={x.enabled} onChange={(e) => setCat(c, { enabled: e.target.checked })} style={{ width: 24, height: 24 }} aria-label={`${LABEL[c][0]} reminder`} />
            </label>
            {x.enabled && (
              <div className="row" style={{ marginTop: 8, gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <TimeSelect id={`t-${c}`} aria-label={`${LABEL[c][0]} time`} value={x.times[0] ?? '08:00'} onChange={(e) => e.target.value && setCat(c, { times: [e.target.value] })} />
                <Select aria-label={`${LABEL[c][0]} days`} value={[...x.days].sort().join('')} onChange={(e) => setCat(c, { days: [...e.target.value].map(Number) })}>
                  {!PRESETS.some(([v]) => v === [...x.days].sort().join('')) && <option value={[...x.days].sort().join('')}>{[...x.days].sort().map((d) => DAY_NAMES[d].slice(0, 3)).join(', ')}</option>}
                  {PRESETS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
                </Select>
              </div>
            )}
          </div>
        );
      })}
      {anyOn && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer', padding: '10px 0', fontWeight: 600 }}>Quiet hours and more</summary>
          <div className="label" style={{ marginBottom: 6 }}>Quiet hours (no reminders)</div>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <TimeSelect aria-label="Quiet from" value={p.quietFrom} onChange={(e) => e.target.value && save({ ...p, quietFrom: e.target.value })} style={{ maxWidth: 130, minHeight: 40 }} />
            <span className="sm mut">to</span>
            <TimeSelect aria-label="Quiet until" value={p.quietUntil} onChange={(e) => e.target.value && save({ ...p, quietUntil: e.target.value })} style={{ maxWidth: 130, minHeight: 40 }} />
          </div>
          <label className="field-sm"><span className="label">Most reminders in a day</span>
            <Select value={p.maxPerDay} onChange={(e) => save({ ...p, maxPerDay: Number(e.target.value) })} aria-label="Most reminders in a day">{[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}</Select>
          </label>
          <p className="sm mut" style={{ marginTop: 6 }}>Time zone: {p.tz === 'UTC' ? deviceZone() : p.tz}. {p.tz !== 'UTC' && p.tz !== deviceZone() && <button type="button" className="link-btn" style={{ minHeight: 0 }} onClick={() => save({ ...p, tz: deviceZone() })}>Use this device’s</button>}</p>
          <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => save({ ...p, snoozedUntil: Date.now() + 86_400_000 })}>{p.snoozedUntil > Date.now() ? 'Snoozed for today' : 'Snooze for a day'}</button>
            <button className="btn" aria-pressed={p.paused} onClick={() => save({ ...p, paused: !p.paused })}>{p.paused ? 'Resume reminders' : 'Pause all reminders'}</button>
          </div>
        </details>
      )}
    </div>
  );
}
