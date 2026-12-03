import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

/*
 * The Settings page's parts (app/account).
 *
 * Laid out as most settings pages are: a group is a heading, a line on what it
 * is for, and one card holding a row per setting with a hairline between
 * them. A row says what the setting is on the left, with its current value or
 * a line about it, and has its control on the right; whatever the control
 * opens (a form, an error) goes underneath, across the whole row.
 */

export function SettingsGroup({ id, title, hint, danger = false, children }) {
  return (
    <section className="set-group" id={id} aria-labelledby={`${id}-h`}>
      <div className="set-group-head">
        <h3 className="tset-h" id={`${id}-h`}>{title}</h3>
        {hint ? <p className="small muted">{hint}</p> : null}
      </div>
      <div className={`card set-card${danger ? ' is-danger' : ''}`}>{children}</div>
    </section>
  );
}

export function SettingRow({ name, sub, lead, children, more, rowRef, nameId }) {
  return (
    <div className="set-row" ref={rowRef}>
      {lead ? <div className="set-row-lead">{lead}</div> : null}
      <div className="set-row-text">
        <div className="set-row-name" id={nameId}>{name}</div>
        {sub ? <div className="small muted">{sub}</div> : null}
      </div>
      {children ? <div className="set-row-ctl">{children}</div> : null}
      {more ? <div className="set-row-more">{more}</div> : null}
    </div>
  );
}

/** A row that is a way somewhere else: the whole row is the link. */
export function SettingLink({ href, name, sub }) {
  return (
    <Link className="set-row" href={href}>
      <div className="set-row-text">
        <div className="set-row-name">{name}</div>
        {sub ? <div className="small muted">{sub}</div> : null}
      </div>
      <div className="set-row-ctl"><ChevronRight size={16} aria-hidden="true" /></div>
    </Link>
  );
}
