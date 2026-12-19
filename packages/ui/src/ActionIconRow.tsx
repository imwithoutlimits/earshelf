import type { ReactNode } from 'react';

export interface ActionIcon {
  key: string;
  /** Full action wording: the accessible name and the hover/focus tooltip. */
  label: string;
  /** Tiny caption under the icon, so meaning is visible on touch without hover. */
  caption: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** Filled accent circle for the one primary action in the row, if any. */
  primary?: boolean;
  /** Accent-tinted circle for an on/active state (e.g. bookmarked). */
  active?: boolean;
}

/**
 * Secondary actions as one compact, centred, single-line icon row, replacing
 * scattered wrapping pill clusters. Theming comes from each app's own CSS
 * variables (see action-icon-row.css), so EarShelf and Tapestry keep their
 * own skins. Primary CTAs and choice chips stay labelled elsewhere.
 */
export function ActionIconRow({ label, actions, align = 'center' }: { label: string; actions: ActionIcon[]; align?: 'center' | 'start' }) {
  const shown = actions.filter(Boolean);
  if (!shown.length) return null;
  return (
    <div className={`action-icon-row${align === 'start' ? ' is-start' : ''}`} role="group" aria-label={label}>
      {shown.map((a) => (
        <button
          key={a.key}
          type="button"
          className="action-icon"
          aria-label={a.label}
          aria-pressed={a.pressed}
          data-tooltip={a.label}
          disabled={a.disabled}
          onClick={a.onClick}
        >
          <span className={`action-icon-badge${a.primary ? ' is-primary' : ''}${a.active ? ' is-active' : ''}`}>{a.icon}</span>
          <span className="action-icon-caption" aria-hidden="true">{a.caption}</span>
        </button>
      ))}
    </div>
  );
}
