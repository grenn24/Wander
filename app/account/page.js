'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  UserRound, ChevronLeft, LogOut, SlidersHorizontal, Bell, Plug, KeyRound, FileText, TriangleAlert,
} from 'lucide-react';
import AppProvider, { useApp } from '@/components/AppProvider';
import TopBar from '@/components/TopBar';
import CalendarLink from '@/components/CalendarLink';
import HomeAirports from '@/components/HomeAirports';
import AccountPassword from '@/components/AccountPassword';
import AccountName from '@/components/AccountName';
import DeleteAccount from '@/components/DeleteAccount';
import NotificationSettings from '@/components/NotificationSettings';
import { TripCurrency, Appearance } from '@/components/AccountPreferences';
import { SettingsGroup, SettingRow, SettingLink } from '@/components/SettingRow';
import { isResetReturn } from '@/lib/passwordReset';

/**
 * The account, as opposed to any of the trips on it.
 *
 * There was nowhere for this before: everything with a settings page was a
 * trip, so anything that belonged to the person rather than the plan ended up
 * filed under whichever trip they happened to be looking at. A calendar
 * connection is the clearest case — granted once, for good, and nothing to do
 * with the trip that was on screen when it was asked for.
 *
 * Grouped the way most settings pages are (profile, preferences,
 * notifications, connected apps, signing in, the legal pages, and deleting the
 * account last), listed
 * down the side, with the one picked shown beside the list
 * (components/SettingRow.jsx), so a setting is found where people already
 * look for it and the page never shows everything at once.
 *
 * Called Settings wherever people see it (the menu, this heading), the
 * general ones as against a trip's own; the route stays /account because
 * password-reset links already land here.
 */

const GROUPS = [
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'connected', label: 'Connected apps', icon: Plug },
  { id: 'signing-in', label: 'Signing in', icon: KeyRound },
  { id: 'legal', label: 'Privacy and terms', icon: FileText },
  { id: 'delete', label: 'Delete account', icon: TriangleAlert },
];

const FIRST = GROUPS[0].id;
const hrefOf = (id) => (id === FIRST ? '/account' : `/account?section=${id}`);

/*
 * Which group is open, kept in the address (?section=) so it can be linked to
 * and so it survives the trip to Google and back when a calendar is connected
 * (the return keeps the query, not the fragment). A password-reset link opens
 * Signing in, where the new password is chosen.
 */
function sectionFrom(search) {
  if (isResetReturn(search)) return 'signing-in';
  const asked = new URLSearchParams(search || '').get('section');
  return GROUPS.some((g) => g.id === asked) ? asked : FIRST;
}

function Account() {
  const { user, signOut, resetting } = useApp();
  const [open, setOpen] = useState(FIRST);
  const nav = useRef(null);

  useEffect(() => { setOpen(sectionFrom(window.location.search)); }, []);
  useEffect(() => { if (resetting) setOpen('signing-in'); }, [resetting]);
  // On a phone the list is a row that scrolls sideways: keep the open one in it.
  useEffect(() => {
    const on = nav.current && nav.current.querySelector('[aria-current="page"]');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open]);

  function show(id, e) {
    // A modified click opens it in a new tab, as a link should.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    setOpen(id);
    window.history.replaceState(null, '', hrefOf(id));
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  }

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
              Your account and preferences. Each trip has its own, under Trip settings on its itinerary.
            </div>
          </div>

          <div className="settings">
            <nav className="settings-nav" aria-label="Settings sections" ref={nav}>
              {GROUPS.map(({ id, label, icon: Icon }) => (
                <a key={id} href={hrefOf(id)} aria-current={open === id ? 'page' : undefined}
                  onClick={(e) => show(id, e)}>
                  <Icon size={16} aria-hidden="true" /> {label}
                </a>
              ))}
            </nav>

            {/* One group at a time, the one picked in the list. */}
            <div className="settings-body">
              {open === 'profile' ? (
                <SettingsGroup id="profile" title="Profile"
                  hint="Who you are to the people on your trips.">
                  <AccountName />
                  <SettingRow name="Email" sub={(user && user.email) || '—'} />
                </SettingsGroup>
              ) : null}

              {open === 'preferences' ? (
                <SettingsGroup id="preferences" title="Preferences"
                  hint="Where trips start from, and how Wander looks.">
                  <HomeAirports />
                  <TripCurrency />
                  <Appearance />
                </SettingsGroup>
              ) : null}

              {open === 'notifications' ? (
                <SettingsGroup id="notifications" title="Notifications"
                  hint="Emails about your trips: a briefing on each day of them.">
                  <NotificationSettings />
                </SettingsGroup>
              ) : null}

              {open === 'connected' ? (
                <SettingsGroup id="connected" title="Connected apps"
                  hint="Services Wander can use on your behalf, only once you connect them.">
                  <CalendarLink mode="account" />
                </SettingsGroup>
              ) : null}

              {open === 'signing-in' ? (
                <SettingsGroup id="signing-in" title="Signing in"
                  hint="How you get into Wander, and out of it.">
                  <AccountPassword />
                  {/* An account page is where people look for the way out. */}
                  <SettingRow name="Sign out"
                    sub="Your trips and account follow you to any device you sign in on.">
                    <button className="btn sm" type="button" onClick={signOut}>
                      <LogOut size={15} /> Sign out
                    </button>
                  </SettingRow>
                </SettingsGroup>
              ) : null}

              {open === 'legal' ? (
                <SettingsGroup id="legal" title="Privacy and terms"
                  hint="What Wander does with your data, and what you agree to.">
                  <SettingLink href="/privacy" name="Privacy policy"
                    sub="What Wander keeps, who it is shared with, and how to have it deleted." />
                  <SettingLink href="/terms" name="Terms of service"
                    sub="What you agree to by using Wander." />
                </SettingsGroup>
              ) : null}

              {open === 'delete' ? (
                <SettingsGroup id="delete" title="Delete account" danger
                  hint="Permanent. Read what it does before you start.">
                  <DeleteAccount />
                </SettingsGroup>
              ) : null}
            </div>
          </div>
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
