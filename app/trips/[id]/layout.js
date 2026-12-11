'use client';

import { use, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutGrid, Printer, Binoculars } from 'lucide-react';
import TripProvider, { useTrip } from '@/components/TripProvider';
import { useApp } from '@/components/AppProvider';
import { warmDesk } from '@/lib/sharedPlanningDesk';
import TopBar from '@/components/TopBar';
import PrintView from '@/components/PrintView';
import { CommandProvider, CommandTrigger } from '@/components/Command';
import TodayButton from '@/components/TodayButton';
import TripTabWaiting from '@/components/TripTabWaiting';
import Tourist from '@/components/Tourist';
import { TAB_ICONS, TRIP_HOME, TRIP_NAV, isTripTab, resolveTab } from '@/lib/icons';
import { readTripTab, writeTripTab } from '@/lib/tripTab';
import { askPath, openChatOf, useOpenChat } from '@/lib/askRoute';

// The tabs worth returning to. Settings is a dialog over the itinerary, not a
// place to land.
const REMEMBERED = TRIP_NAV.map((t) => t.id);

function browserStorage() {
  try { return window.localStorage; } catch { return null; }
}

export default function TripLayout({ children, params }) {
  const { id } = use(params);
  return (
    <TripProvider tripId={id}>
      <TripChrome tripId={id}>{children}</TripChrome>
    </TripProvider>
  );
}

function TripChrome({ tripId, children }) {
  const { trip, online, ready, notFound, loadError, reload, days, activities, packing, members } = useTrip();
  const pathname = usePathname();
  const { supabase, user } = useApp();
  // The itinerary's planning desk notes, fetched alongside the trip so they
  // are there the moment the itinerary opens rather than a moment after.
  useEffect(() => { if (user) warmDesk(supabase, tripId); }, [supabase, user, tripId]);
  const tabRef = useRef(null);
  const [touring, setTouring] = useState(false);

  /*
   * How much of the bottom edge the tab bar occupies.
   *
   * It is fixed, so it takes no space in the flow — which is exactly why
   * anything drawn full-height underneath it (the map) has to be told. Not its
   * height: it floats clear of the bottom by eight pixels plus whatever the
   * safe area adds, and a panel sitting on its height alone tucks under it by
   * that much. The distance from the bottom of the window to its top edge is
   * the number that is actually wanted, and it is zero on desktop where the
   * bar is not displayed at all.
   */
  useEffect(() => {
    const el = tabRef.current;
    const shell = el && el.closest('.shell');
    if (!el || !shell || typeof ResizeObserver === 'undefined') return undefined;
    const read = () => {
      const box = el.getBoundingClientRect();
      const used = box.height ? Math.max(0, Math.round(window.innerHeight - box.top)) : 0;
      shell.style.setProperty('--tabbar-h', `${used}px`);
    };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    // ViewportInsets settles the Safari toolbar offset after viewport events.
    // Its CSS update moves the footer without resizing the footer itself.
    const insets = new MutationObserver(read);
    insets.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    read();
    window.addEventListener('resize', read);
    window.visualViewport?.addEventListener('resize', read);
    window.visualViewport?.addEventListener('scroll', read);
    return () => {
      ro.disconnect();
      insets.disconnect();
      window.removeEventListener('resize', read);
      window.visualViewport?.removeEventListener('resize', read);
      window.visualViewport?.removeEventListener('scroll', read);
    };
  }, []);

  // The tab is the segment after the trip's id, found by name rather than by
  // position — a leading or trailing slash shifts the positions, which once
  // silently pinned this to "itinerary" — and not the last one, which for a
  // chat (/assistant/<chat>) is the chat.
  const segments = pathname.split('/').filter(Boolean);
  const at = segments.indexOf(tripId);
  const segment = at < 0 ? undefined : segments[at + 1];
  // The bare /trips/<id> is only ever passed through on the way to a tab.
  const atIndex = at >= 0 && !segment;
  const active = isTripTab(segment) ? resolveTab(segment) : atIndex ? null : TRIP_HOME;

  // The Assistant's links lead back to the chat open in it, not a new one.
  const openChat = useOpenChat(tripId);
  const tabHref = (tab) => (tab === 'assistant' ? askPath(tripId, openChat) : `/trips/${tripId}/${tab}`);

  // Opened without a tab: go back to the one this trip was last left on.
  const router = useRouter();
  useEffect(() => {
    if (!atIndex) return;
    const tab = readTripTab(browserStorage(), tripId, REMEMBERED) || TRIP_HOME;
    router.replace(tab === 'assistant' ? askPath(tripId, openChatOf(tripId)) : `/trips/${tripId}/${tab}`);
  }, [atIndex, tripId, router]);

  // And remember the tab now open for next time.
  useEffect(() => {
    if (active && REMEMBERED.includes(active)) writeTripTab(browserStorage(), tripId, active);
  }, [active, tripId]);

  /*
   * The browser tab says which trip, and where in it. The trip is only known
   * once it has loaded in the browser, so this cannot be the route's metadata.
   * Put back on the way out only if it is still ours: the page being opened
   * may already have set its own.
   */
  const tripName = trip && trip.name;
  const tabLabel = (TRIP_NAV.find((t) => t.id === active) || {}).label || '';
  useEffect(() => {
    if (!tripName) return undefined;
    const was = document.title;
    const mine = `${tripName}${tabLabel ? ` · ${tabLabel}` : ''} — Wander`;
    document.title = mine;
    return () => { if (document.title === mine) document.title = was; };
  }, [tripName, tabLabel]);

  if (ready && notFound) {
    return (
      <div className="shell">
        <TopBar />
        <main className="main main-plain">
          <div className="wrap">
            <div className="empty empty-lg">
              <p className="empty-title">Trip not found</p>
              <p className="small muted" style={{ marginTop: 0 }}>
                It may have been deleted, or you may no longer be a member. If someone shared it
                with you, open their link again to rejoin.
              </p>
              <Link className="btn primary" href="/trips">Back to your trips</Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // The Assistant has a prompt box of its own along the bottom, right where
  // the floating command pill would sit on top of it.
  return (
    <CommandProvider floating={!!active && active !== 'map' && active !== 'assistant'}>
      {/*
        * The map is one tap away from every tab of a trip, and its script and
        * tiles come from Google. Opening those connections while the trip
        * itself is loading takes the handshakes off the front of the map.
        */}
      <link rel="preconnect" href="https://maps.googleapis.com" />
      <link rel="preconnect" href="https://maps.gstatic.com" crossOrigin="anonymous" />
      <div className="shell">
        <TopBar
          online={online}
          tools={(
            <>
              {/* Trip settings is not up here: it is a button under the trip's
                  heading on the itinerary (and "Trip settings" in the command
                  bar from any tab), so the bar holds only what every tab uses. */}
              {/* Always here. Before the trip it is a rehearsal of day one,
                  during it the thing you actually open the app for. */}
              <button className="btn ghost sm icon-btn" type="button"
                data-tip="Traveller mode" aria-label="Traveller mode"
                onClick={() => setTouring(true)}>
                <Binoculars size={16} />
              </button>
              <CommandTrigger />
            </>
          )}
        >
          {/* No back chevron here: the sections are one tap apart in the rail
              (or the tab bar on a phone), and the Wander mark beside the name
              leads out to all trips. */}
          {/* A shimmer the width of a trip name, rather than the word
              "Loading" sitting where the name will be. */}
          {trip ? (
            <span className="crumb" data-tip={trip.name}>{trip.name}</span>
          ) : (
            <span className="crumb skel skel-crumb" aria-hidden="true" />
          )}
        </TopBar>

        <TodayButton trip={trip} activities={activities} onOpen={() => setTouring(true)} />
        <div className="body">
          <nav className="rail" aria-label="Trip sections">
            {TRIP_NAV.map((t) => {
              const Icon = TAB_ICONS[t.id];
              return (
                <Link key={t.id} href={tabHref(t.id)} aria-current={active === t.id}>
                  <span className="ico" aria-hidden="true"><Icon size={17} /></span>{t.label}
                </Link>
              );
            })}
            <div className="rail-spacer" />
            <button type="button" onClick={() => window.print()}>
              <span className="ico" aria-hidden="true"><Printer size={17} /></span>Print / PDF
            </button>
            <Link href="/trips">
              {/* The same mark as Trips in the home nav; a plus read as "new trip". */}
              <span className="ico" aria-hidden="true"><LayoutGrid size={17} /></span>All trips
            </Link>
          </nav>

          <main className="main">
            <div className="wrap">
              {loadError ? (
                <div className="card" role="alert" style={{ padding: 20, marginBottom: 16 }}>
                  <p style={{ marginTop: 0 }}>Could not load {ready ? 'the latest trip updates' : 'your trip'}.</p>
                  <p className="small muted">{loadError}</p>
                  <button className="btn primary" type="button" onClick={reload}>Try again</button>
                </div>
              ) : null}
              {/* The tab being opened, in outline, until the trip is here. */}
              {ready ? children : !loadError ? <TripTabWaiting tab={active || TRIP_HOME} /> : null}
            </div>
          </main>
        </div>

        <nav className="tabbar" ref={tabRef} aria-label="Trip sections">
          {TRIP_NAV.map((t) => {
            const Icon = TAB_ICONS[t.id];
            return (
              <Link key={t.id} href={tabHref(t.id)} aria-current={active === t.id} title={t.label}>
                <span className="ico" aria-hidden="true"><Icon size={20} /></span>
                <span className="sr-only">{t.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {touring ? <Tourist onClose={() => setTouring(false)} /> : null}

      <PrintView trip={trip} days={days} activities={activities}
        packing={packing} members={members} />
    </CommandProvider>
  );
}
