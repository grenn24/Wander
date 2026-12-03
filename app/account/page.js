'use client';

import Link from 'next/link';
import { UserRound, ChevronLeft, LogOut } from 'lucide-react';
import AppProvider, { useApp } from '@/components/AppProvider';
import TopBar from '@/components/TopBar';
import CalendarLink from '@/components/CalendarLink';
import HomeAirports from '@/components/HomeAirports';
import AccountPassword from '@/components/AccountPassword';

/**
 * The account, as opposed to any of the trips on it.
 *
 * There was nowhere for this before: everything with a settings page was a
 * trip, so anything that belonged to the person rather than the plan ended up
 * filed under whichever trip they happened to be looking at. A calendar
 * connection is the clearest case — granted once, for good, and nothing to do
 * with the trip that was on screen when it was asked for.
 *
 * Called Settings wherever people see it (the menu, this heading), the
 * general ones as against a trip's own; the route stays /account because
 * password-reset links already land here.
 */
function Account() {
  const { user, displayName, signOut } = useApp();

  return (
    <div className="shell">
      <TopBar>
        <Link href="/trips" className="crumb-back" data-tip="All trips" aria-label="All trips">
          <ChevronLeft size={16} />
        </Link>
        <span className="crumb">Settings</span>
      </TopBar>

      <main className="main main-plain">
        <div className="wrap">
          <div className="page-head">
            <h2>Settings</h2>
            <div className="small muted">
              {displayName}{user && user.email ? ` · ${user.email}` : ''}
            </div>
          </div>

          <HomeAirports />

          <CalendarLink mode="account" />

          <AccountPassword />

          {/* This card only repeated the email from the heading above it. An
              account page is where people look for the way out, so it has one,
              last, where a way out usually is. */}
          <section className="card tset">
            <h3 className="tset-h"><UserRound size={15} aria-hidden="true" /> You</h3>
            <p className="tset-hint">Your trips, home airport and calendar follow this sign-in on any device.</p>
            <button className="btn" type="button" onClick={signOut}><LogOut size={15} /> Sign out</button>
          </section>
        </div>
      </main>
    </div>
  );
}

export default function AccountPage() {
  return (
    <AppProvider>
      <Account />
    </AppProvider>
  );
}
