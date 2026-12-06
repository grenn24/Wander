import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { rateFor } from '@/lib/fx';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * The rate from one currency into the trip's, for the spending form on the
 * Budget page (lib/fx.js). Signed in only: it is the app's, not a public
 * exchange-rate service.
 */
export async function GET(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  const q = new URL(req.url).searchParams;
  const from = String(q.get('from') || '').toUpperCase();
  const to = String(q.get('to') || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
    return Response.json({ error: 'Which currencies?' }, { status: 400 });
  }
  const found = await rateFor(from, to);
  return Response.json(found || { rate: null }, { headers: { 'Cache-Control': 'private, max-age=600' } });
}
