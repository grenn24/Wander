import { admin } from '@/lib/supabaseServer';
import { missingTable } from '@/lib/notify/log';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * The two links in Wander's emails that act without signing in, keyed by the
 * person's token (notification_settings.token):
 *
 *   POST ?do=confirm&t=…       this address is mine: briefings may start
 *   POST ?do=unsubscribe&t=…   stop emailing me
 *
 * POST only. Mail scanners (Outlook's Safe Links and the like) open every link
 * in an email to check it, so a GET that acted would confirm an address its
 * owner never looked at, or unsubscribe someone who never asked. The links in
 * the emails open a page (app/notifications) whose button posts here; mail
 * clients that offer their own Unsubscribe post here directly (RFC 8058, the
 * List-Unsubscribe-Post header).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req) {
  const q = new URL(req.url).searchParams;
  const token = q.get('t') || '';
  const action = q.get('do');
  if (!UUID.test(token) || (action !== 'confirm' && action !== 'unsubscribe')) {
    return Response.json({ error: 'This link is not complete. Open it from the email again.' }, { status: 400 });
  }
  const db = admin();
  if (!db) return Response.json({ error: 'Email notifications are not available yet.' }, { status: 503 });

  try {
    const { data: row, error } = await db.from('notification_settings')
      .select('user_id, email, enabled, confirmed_at').eq('token', token).maybeSingle();
    if (error) {
      if (missingTable(error)) return Response.json({ error: 'Email notifications are not available yet.' }, { status: 503 });
      throw new Error(error.message);
    }
    if (!row) return Response.json({ error: 'This link does not work any more.' }, { status: 404 });

    const now = new Date().toISOString();
    if (action === 'unsubscribe') {
      const { error: err } = await db.from('notification_settings')
        .update({ enabled: false, updated_at: now }).eq('token', token);
      if (err) throw new Error(err.message);
      return Response.json({ ok: true, done: 'unsubscribed' });
    }

    // The confirmation was sent to row.email; it only counts while that is
    // still the account's address.
    const { data } = await db.auth.admin.getUserById(row.user_id);
    const current = (data && data.user && data.user.email) || '';
    if (!row.email || current.toLowerCase() !== row.email.toLowerCase()) {
      return Response.json({
        error: 'This link was for an earlier address. Turn email notifications on again in Settings.',
      }, { status: 409 });
    }
    if (!row.confirmed_at) {
      const { error: err } = await db.from('notification_settings')
        .update({ confirmed_at: now, updated_at: now }).eq('token', token);
      if (err) throw new Error(err.message);
    }
    return Response.json({ ok: true, done: 'confirmed', enabled: row.enabled });
  } catch {
    return Response.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}
