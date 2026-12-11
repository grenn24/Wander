'use client';
import { useState } from 'react';
import { SquarePen, X } from 'lucide-react';
import GrowArea from '@/components/GrowArea';
import st from './AskReview.module.css';

/**
 * A proposed change's own buttons, at the end of its row in the review:
 * Edit, where it can be edited, and Leave out. Leaving one out drops it from
 * the proposal, not from the trip, so it asks nothing first.
 */
export function RowActions({
  label, onEdit, onDrop, disabled = false,
}) {
  if (!onEdit && !onDrop) return null;
  return (
    // A div: .cmd-ops stretches a row's first span, which is meant to be its words.
    <div className={st.acts}>
      {onEdit ? (
        <button className="btn ghost sm icon-btn" type="button" disabled={disabled}
          data-tip="Edit" aria-label={`Edit ${label}`} onClick={onEdit}>
          <SquarePen size={14} />
        </button>
      ) : null}
      {onDrop ? (
        <button className="btn ghost sm icon-btn" type="button" disabled={disabled}
          data-tip="Leave out" aria-label={`Leave out ${label}`} onClick={onDrop}>
          <X size={15} />
        </button>
      ) : null}
    </div>
  );
}

/**
 * A proposed change's words, edited in its row: Done keeps them in the
 * proposal (nothing is saved to the trip until Apply), Cancel or Escape
 * leaves them as they were. `lines` for text where Enter starts a new line.
 */
export function TextEdit({
  value, label, onDone, onCancel, empty = false, lines = false,
}) {
  const [text, setText] = useState(value || '');
  const ok = empty || !!text.trim();
  const done = () => { if (ok) onDone(text.trim()); };
  return (
    <div className={st.edit}>
      <GrowArea value={text} aria-label={label} autoFocus
        onChange={(e) => setText(e.target.value)}
        onSubmit={lines ? undefined : done}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }} />
      <div className={st.editActs}>
        <button className="btn sm" type="button" onClick={onCancel}>Cancel</button>
        <button className="btn sm primary" type="button" disabled={!ok} onClick={done}>Done</button>
      </div>
    </div>
  );
}
