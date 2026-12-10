import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

export interface SettingsSectionProps {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

export function SettingsSection({ title, description, children, className = '' }: SettingsSectionProps) {
  return (
    <section className={`ui-settings-section ${className}`.trim()} aria-label={title}>
      <div className="ui-settings-section-head">
        <h2 className="sub ui-settings-section-title">{title}</h2>
        {description && <p className="hint ui-settings-section-desc">{description}</p>}
      </div>
      <div className="card stack ui-settings-section-card">{children}</div>
    </section>
  );
}

export interface SettingsRowProps {
  label: string;
  description?: string;
  value?: ReactNode;
  icon?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  chevron?: boolean;
}

export function SettingsRow({
  label,
  description,
  value,
  icon,
  trailing,
  onClick,
  disabled = false,
  chevron = false,
}: SettingsRowProps) {
  const content = (
    <>
      <div className="ui-settings-row-main">
        {icon && (
          <span className="ui-settings-row-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <span className="ui-settings-row-text">
          <span className="ui-settings-row-label">{label}</span>
          {description && <span className="hint ui-settings-row-sub">{description}</span>}
        </span>
      </div>
      {(value !== undefined || trailing !== undefined || chevron) && (
        <span className="ui-settings-row-end">
          {value !== undefined && <span className="ui-settings-row-value">{value}</span>}
          {trailing}
          {chevron && <ChevronRight size={16} className="ui-settings-row-chevron" aria-hidden="true" />}
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className="ui-settings-row ui-settings-row--interactive wells-pressable"
        onClick={onClick}
        disabled={disabled}
      >
        {content}
      </button>
    );
  }

  return <div className="ui-settings-row">{content}</div>;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedPillProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedPill<T extends string>({
  label,
  value,
  options,
  onChange,
  className = '',
}: SegmentedPillProps<T>) {
  return (
    <div
      className={`ui-segmented-pill ${className}`.trim()}
      role="radiogroup"
      aria-label={label}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={opt.disabled}
            className={`ui-segmented-pill-btn wells-pressable${active ? ' is-active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon && (
              <span className="ui-segmented-pill-icon" aria-hidden="true">
                {opt.icon}
              </span>
            )}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function ToggleSwitch({
  id,
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: ToggleSwitchProps) {
  return (
    <div className="ui-toggle-row">
      <label htmlFor={id} className="ui-toggle-text">
        <span className="ui-toggle-label">{label}</span>
        {description && <span className="hint ui-toggle-desc">{description}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        className={`ui-switch wells-pressable${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="ui-switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}
