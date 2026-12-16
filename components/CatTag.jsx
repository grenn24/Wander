import { categoryIcon } from '@/lib/icons';

/**
 * An activity's type as a pill: its icon and its name, in the type's colour.
 * `icon` for a stop's own (a flight rather than any transport), `children`
 * for words other than the type's name (Check-in).
 */
export default function CatTag({ id, icon = null, children }) {
  const Icon = icon || categoryIcon(id);
  return (
    <span className={`cattag cat-${id}`}>
      <Icon size={12} strokeWidth={2.4} aria-hidden="true" />{children}
    </span>
  );
}
