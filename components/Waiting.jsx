/*
 * The shape of something that is on its way.
 *
 * Content being fetched is drawn as `.skel` blocks the size of what will
 * replace it, so the page holds still when it lands, rather than as a line
 * saying "Loading". A whole page that cannot show anything yet has the plane
 * (Loading.jsx) instead, and a button that is doing something keeps its
 * spinner: those are waits for an action, not for content.
 *
 * The blocks are hidden from screen readers, so `label` is what is announced:
 * say what is being waited for ("Finding the trains"), with no "…".
 */

export default function Waiting({ label, as: Tag = 'div', className, style, children }) {
  return (
    <Tag className={className} style={style} role="status">
      <span className="sr-only">{label}</span>
      {children}
    </Tag>
  );
}

/** One block. `w` and `h` take any CSS length; a line of text needs neither. */
export function Skel({ w, h, className = '', style, as: Tag = 'span' }) {
  const size = w != null || h != null ? { width: w, height: h, ...style } : style;
  return <Tag className={`skel${className ? ` ${className}` : ''}`} style={size} aria-hidden="true" />;
}
