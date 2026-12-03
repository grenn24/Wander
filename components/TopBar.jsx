'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Sun, Moon, Palette, ChevronDown, LogOut, House, UserCog, LayoutGrid,
} from 'lucide-react';
import { useApp, useTheme } from '@/components/AppProvider';
import BrandMark from '@/components/BrandMark';
import Popover from '@/components/Popover';
import Presence from '@/components/Presence';
import { initials } from '@/lib/util';

/**
 * Global chrome. `children` slots into the middle for page-specific context
 * (a trip name, a breadcrumb); presence avatars are passed in only where they
 * mean something, which is inside a trip.
 *
 * On phones this collapses to the platform convention — back, title, and two
 * icon actions — because a row of words at 375px is a queue, not a toolbar.
 * Getting down to two meant deciding what a permanent slot is worth: the theme
 * switch is a preference set once and moved into the account menu, and the
 * presence pill has nothing to say while you are the only one here, so on a
 * phone it waits until somebody else arrives.
 *
 * The trailing control is always the account menu: your name opens it, and
 * signing out lives there on every page rather than only inside a trip.
 * `menu` adds page-specific items above the account ones — [{ id, label,
 * icon, href | onClick }].
 */
export default function TopBar({ children, online = [], menu = [], tools = null }) {
  const { displayName, user, signOut } = useApp();
  const { dark, toggle } = useTheme();
  const ref = useRef(null);
  const menuBtn = useRef(null);
  const [open, setOpen] = useState(false);
  const who = displayName || 'Guest';

  /*
   * Sticky children below are offset by --topbar-h, and the bar's real height
   * moves with the breakpoint, the font and the presence chips. Measuring it
   * is the only version of this that cannot drift; the CSS value is the
   * fallback for the first paint.
   */
  useEffect(() => {
    const el = ref.current;
    const shell = el && el.closest('.shell');
    if (!el || !shell || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      shell.style.setProperty('--topbar-h', `${Math.round(el.getBoundingClientRect().height)}px`);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header className="topbar" ref={ref}>
      <Link href="/trips" className="brand-link" data-tip="All trips"
        aria-label="Wander — all trips">
        <BrandMark />
        <span className="brand-word">Wander</span>
      </Link>

      {children}

      <div className="grow" />

      {tools}

      <Presence online={online} meId={user ? user.id : null} />

      <button ref={menuBtn} className="btn ghost sm who" type="button"
        data-tip="Account"
        aria-haspopup="menu" aria-expanded={open} aria-label={`Account — ${who}`}
        onClick={() => setOpen((o) => !o)}>
        <span className="who-mark" aria-hidden="true">{initials(who)}</span>
        <span className="who-full">{who}</span>
        <ChevronDown size={14} className="who-chev" aria-hidden="true" />
      </button>

      {/* Always rendered, so closing it can be a transition (see Popover). */}
      <Popover anchorEl={menuBtn.current} open={open} width={228}
        onClose={() => setOpen(false)}>
        <div className="act-menu" role="menu">
          <p className="menu-who">
            {who}
            {user && user.email ? <span className="menu-who-sub">{user.email}</span> : null}
          </p>

          {menu.map((m) => {
            const Icon = m.icon;
            return m.href ? (
              <Link key={m.id} href={m.href} role="menuitem" onClick={() => setOpen(false)}>
                <Icon size={15} /> {m.label}
              </Link>
            ) : (
              <button key={m.id} type="button" role="menuitem"
                onClick={() => { setOpen(false); m.onClick(); }}>
                <Icon size={15} /> {m.label}
              </button>
            );
          })}

          {menu.length ? <div className="menu-rule" /> : null}

          {/* The trip list, from wherever you are: the section tabs only
              show on the list pages, and inside a trip the brand mark is
              the only other way back. */}
          <Link href="/trips" role="menuitem" onClick={() => setOpen(false)}>
            <LayoutGrid size={15} /> My trips
          </Link>

          {/* Settings that belong to the person rather than to any one trip:
              home airport, calendar, password. Inside a trip the gear beside
              this menu is that trip's own settings, so this one wears the
              person-with-a-gear rather than a second plain gear. */}
          <Link href="/account" role="menuitem" onClick={() => setOpen(false)}>
            <UserCog size={15} /> Settings
          </Link>

          {/* The front of the site, which is otherwise unreachable once you
              are inside: every route out of here goes further in, and the
              brand mark is already spoken for by the trip list. */}
          <Link href="/" role="menuitem" onClick={() => setOpen(false)}>
            <House size={15} /> Home page
          </Link>

          {/* A switch, because there are only two looks to pick between and a
              word that changed on each press ("System", "Light", "Dark") had
              to be read to know which one a press would give. Its two ends are
              the two looks, so the knob says which one is on without a word.
              Until it is pressed it follows the device. Left open on purpose:
              the change is worth watching happen. */}
          <button type="button" role="menuitemcheckbox" aria-checked={dark}
            aria-label="Appearance: dark mode" className="menu-switch" onClick={toggle}>
            <Palette size={15} /> Appearance
            <span className="theme-switch" aria-hidden="true">
              <Sun size={12} strokeWidth={2.25} />
              <Moon size={12} strokeWidth={2.25} />
            </span>
          </button>

          <button type="button" role="menuitem"
            onClick={() => { setOpen(false); signOut(); }}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </Popover>
    </header>
  );
}
