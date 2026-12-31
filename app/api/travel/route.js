import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { fitEntries } from '@/lib/travelEntries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const rows = (list, most) => (Array.isArray(list) ? list : []).slice(0, most)
  .filter((r) => r && typeof r === 'object' && !Array.isArray(r));

/**
 * The travel check, for the pages that make entries in the browser
 * (fetchTravelFit, lib/entryChecks.js): new entries in, the same entries out
 * with every time a model chose moved to when the traveller can be there
 * (fitEntries, lib/travelEntries.js).
 *
 *   { groups, given, existing, said, currency, zone }  ->  { groups, notes }
 *
 * `groups[i]` is one entry, or a connecting flight's legs. Signed in, as every
 * way measured is a call on the app's Google account.
 */
export async function POST(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  let body;
  try { body = (await req.json()) || {}; } catch (e) {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }
  const groups = (Array.isArray(body.groups) ? body.groups : []).slice(0, 300).map((g) => rows(g, 6));
  if (!groups.every((g) => g.length)) return Response.json({ error: 'Malformed request.' }, { status: 400 });
  return Response.json(await fitEntries(groups, {
    given: (Array.isArray(body.given) ? body.given : []).map((v) => v === true),
    existing: rows(body.existing, 200),
    said: String(body.said || '').slice(0, 6000),
    currency: /^[A-Z]{3}$/.test(body.currency || '') ? body.currency : '',
    zone: String(body.zone || '').slice(0, 64),
    userId: user.id,
  }));
}
