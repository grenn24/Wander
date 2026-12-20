'use client';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { handleMessageEnter } from '@/lib/messageKeyboard';

/**
 * A text field that grows with what is written in it.
 *
 * A single-line input hides everything past its right edge, which is fine for a
 * name and wrong for a sentence: you cannot re-read what you just typed, and
 * these fields are where people explain themselves. It starts one line tall and
 * grows to a cap set in CSS, after which it scrolls.
 *
 * Desktop Enter submits; Shift+Enter and mobile Enter start a paragraph.
 * Fields without onSubmit always remain ordinary multiline textareas.
 *
 * `fitPlaceholder`: while empty, the field is as tall as its placeholder
 * rather than one line, for a placeholder worth reading whole (the
 * Assistant's suggested reply, which wraps on a phone).
 */
const GrowArea = forwardRef(function GrowArea(
  {
    value, onSubmit, onKeyDown, className = 'input', fitPlaceholder = false, ...rest
  }, ref,
) {
  const inner = useRef(null);
  useImperativeHandle(ref, () => inner.current, []);

  // Measured, not calculated: reset to auto so scrollHeight reports the height
  // the content wants rather than the height it currently has. The cap comes
  // from CSS, and the bar only appears once the text is actually against it —
  // a permanent scrollbar in a two-line field is just clutter.
  // A placeholder counts towards scrollHeight in some browsers and not in
  // others, so it is measured as if it were the value, and the value put back.
  const placeholder = rest.placeholder || '';
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const sizing = fitPlaceholder && !value && placeholder;
    if (sizing) el.value = placeholder;
    el.style.height = 'auto';
    const cap = parseFloat(getComputedStyle(el).maxHeight) || Infinity;
    const want = el.scrollHeight;
    if (sizing) el.value = '';
    el.style.overflowY = want > cap ? 'auto' : 'hidden';
    el.style.height = `${Math.min(want, cap)}px`;
  }, [value, fitPlaceholder, placeholder]);

  return (
    <textarea
      ref={inner}
      rows={1}
      className={`grow-area ${className}`}
      value={value}
      enterKeyHint="enter"
      onKeyDown={(e) => {
        if (onKeyDown) onKeyDown(e);
        if (!rest.disabled) handleMessageEnter(e, onSubmit);
      }}
      {...rest}
    />
  );
});

export default GrowArea;
