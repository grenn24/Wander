'use client';

/*
 * An on/off setting, as a switch: a button with role="switch" whose state is
 * aria-checked, so Space and Enter flip it and a screen reader says "on" or
 * "off". Named by the setting's own label (labelledBy, an element's id) or by
 * `label` when there is none to point at.
 *
 * Its track and knob are the globe's Ideas switch (Globe.module.css), the one
 * switch Wander already had; styles in app/globals.css (.switch).
 */
export default function Switch({ checked, onChange, labelledBy, label, describedBy, disabled = false }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={!!checked}
      aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label}
      aria-describedby={describedBy} disabled={disabled}
      onClick={() => onChange(!checked)}>
      <span className="switch-track" aria-hidden="true" />
    </button>
  );
}
