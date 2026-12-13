'use client';
import { X } from 'lucide-react';

/*
 * The one way out of a map drawer, or of any view inside one: a cross at its
 * top right. Never a Back arrow with a label, which the owner has asked to be
 * rid of more than once. A view that replaced another (a place over the list,
 * a train's departures over its options) closes back to what it replaced, so
 * the cross does what Back did; only the button changes.
 *
 * Put it last in a row whose other end holds the title, or give it a
 * className that pins it to the top right. It is a filled circle (the
 * owner prefers filled buttons to ghost ones), styled once in globals.css
 * (.sheet-close), so every drawer's cross looks the same.
 */
export default function SheetClose({ onClick, label = 'Close', tip = label, className = '', size = 18, ...rest }) {
  return (
    <button type="button" className={`btn icon-btn sheet-close ${className}`.trim()}
      onClick={onClick} aria-label={label} data-tip={tip} {...rest}>
      <X size={size} aria-hidden="true" />
    </button>
  );
}
