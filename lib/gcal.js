'use client';

/**
 * Talking to our own calendar routes from the browser.
 *
 * Every one of them needs to know who is asking, and the only proof of that
 * worth anything is the Supabase access token — so it goes on every request
 * and the server checks it rather than believing a user id in a body.
 */

async function ask(supabase, path, init = {}) {
  const { data } = await supabase.auth.getSession();
  const token = data && data.session ? data.session.access_token : '';
  if (!token) throw new Error('Sign in first.');

  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || 'That did not work.');
    err.code = body.code || '';
    err.status = res.status;
    throw err;
  }
  return body;
}

/*
 * The one Google connection: Calendar, Gmail, or both on the same grant.
 * `{ available, calendar, gmail, connected }`, where `connected` is the
 * calendar.
 */
export function googleStatus(supabase) {
  return ask(supabase, '/api/google/connect');
}

/** Hand the freshly issued Google tokens over for safekeeping. */
export function keepGoogle(supabase, tokens) {
  return ask(supabase, '/api/google/connect', {
    method: 'POST',
    body: JSON.stringify(tokens),
  });
}

/**
 * Disconnect one service ('calendar' or 'gmail') and keep the other. The
 * grant is revoked at Google once nothing is left connected, or straight away
 * when no service is named. Answers `{ calendar, gmail, revoked }`.
 */
export function dropGoogle(supabase, service = '') {
  const q = service ? `?service=${encodeURIComponent(service)}` : '';
  return ask(supabase, `/api/google/connect${q}`, { method: 'DELETE' });
}

/* What each service asks Google for. */
export const GOOGLE_SCOPES = {
  calendar: 'https://www.googleapis.com/auth/calendar.readonly'
    + ' https://www.googleapis.com/auth/calendar.events',
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
};

export function calendarEvents(supabase, from, to) {
  return ask(supabase, `/api/google/events?from=${from}&to=${to}`);
}

export function unpushTrip(supabase, tripId) {
  return ask(supabase, '/api/google/push', {
    method: 'DELETE',
    body: JSON.stringify({ trip_id: tripId }),
  });
}

export function pushTrip(supabase, tripId) {
  return ask(supabase, '/api/google/push', {
    method: 'POST',
    body: JSON.stringify({
      trip_id: tripId,

    }),
  });
}
