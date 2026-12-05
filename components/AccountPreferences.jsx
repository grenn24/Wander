'use client';

import { useState } from 'react';
import { Sun, Moon, SunMoon } from 'lucide-react';
import { useApp, useTheme } from '@/components/AppProvider';
import Select from '@/components/Select';
import Switch from '@/components/Switch';
import { SettingRow } from '@/components/SettingRow';
import { CURRENCIES, currencyOf } from '@/lib/util';
import { clockOf } from '@/lib/clock';

/*
 * Preferences on the Settings page (app/account), each a row with a
 * choice that takes effect as it is picked: there is nothing to type, so no
 * Save to press.
 */

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: c }));

/**
 * What a trip added by hand starts in (app/trips New trip). Every trip began
 * in SGD whoever made it, and each one had to be changed. Kept on the account
 * beside Home, so it follows the person. A planned trip still takes its
 * destination's, which is what the planner prices in.
 */
export function TripCurrency() {
  const { supabase, user, fail } = useApp();
  const saved = currencyOf(user);
  // Shown while it saves, so the choice does not seem to bounce back.
  const [picking, setPicking] = useState('');

  async function pick(next) {
    if (!supabase || next === saved) return;
    setPicking(next);
    const { error } = await supabase.auth.updateUser({ data: { currency: next } });
    setPicking('');
    if (error) fail(error);
  }

  return (
    <SettingRow name="Currency" nameId="pref-currency"
      sub="New trips you add start in it. Each trip can still change its own.">
      <Select id="pref-currency-pick" label="Currency for new trips" value={picking || saved}
        options={CURRENCY_OPTIONS} align="end" onChange={pick} />
    </SettingRow>
  );
}

/**
 * 12- or 24-hour time, wherever a time is shown: the trip, the Assistant, a
 * guide, the daily email (lib/clock.js). Kept on the account, like the
 * currency, so every device and the email follow it.
 */
export function TimeFormat() {
  const { supabase, user, fail } = useApp();
  const saved = clockOf(user);
  // Shown while it saves, so the switch does not seem to bounce back.
  const [picking, setPicking] = useState('');

  async function pick(on) {
    const next = on ? '24h' : '12h';
    if (!supabase || next === saved) return;
    setPicking(next);
    const { error } = await supabase.auth.updateUser({ data: { clock: next } });
    setPicking('');
    if (error) fail(error);
  }

  return (
    <SettingRow name="24-hour time" nameId="pref-clock" sub="14:30 instead of 2:30pm.">
      <Switch checked={(picking || saved) === '24h'} labelledBy="pref-clock" onChange={pick} />
    </SettingRow>
  );
}

const LOOKS = [
  { value: 'system', label: 'Match device', icon: <SunMoon size={14} aria-hidden="true" /> },
  { value: 'light', label: 'Light', icon: <Sun size={14} aria-hidden="true" /> },
  { value: 'dark', label: 'Dark', icon: <Moon size={14} aria-hidden="true" /> },
];

/**
 * Light, dark, or whatever the device is set to. The menu under your name has
 * a switch between the first two for speed; this is the one place to go back
 * to following the device. Kept on the device, not the account, as a phone
 * and a laptop are often set differently.
 */
export function Appearance() {
  const { theme, apply } = useTheme();
  return (
    <SettingRow name="Appearance" nameId="pref-appearance"
      sub="On this device. Match device follows its light or dark setting.">
      <Select id="pref-appearance-pick" label="Appearance" value={theme} options={LOOKS}
        align="end" onChange={apply} />
    </SettingRow>
  );
}
