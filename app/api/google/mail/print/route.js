import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { printableMail, MailUnavailable, MAIL_ID } from '@/lib/gmail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One of the asker's own emails, laid out to be printed: what the browser
 * turns into a PDF to attach to a stop (lib/mailPdf.js), when they approve
 * the Assistant's proposal to.
 *
 * Only ever the signed-in person's own Gmail, by an id from their own
 * search. Nothing is kept here.
 */
export async function POST(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }
  const id = String((body && body.id) || '');
  if (!MAIL_ID.test(id)) return Response.json({ error: 'Which email?' }, { status: 400 });
  try {
    const mail = await printableMail(user.id, id, { signal: req.signal });
    if (!mail) return Response.json({ error: 'That email is no longer in your Gmail.' }, { status: 404 });
    return Response.json(mail, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e && e.code === 'reconnect') {
      return Response.json({ error: 'Connect Gmail again in Settings → Connected apps.', code: 'reconnect' }, { status: 409 });
    }
    if (e instanceof MailUnavailable) {
      return Response.json({ error: 'Gmail cannot be read on this app yet.' }, { status: 503 });
    }
    console.error('[gmail] print failed:', (e && e.message) || e);
    return Response.json({ error: 'Could not read that email just now.' }, { status: 502 });
  }
}
