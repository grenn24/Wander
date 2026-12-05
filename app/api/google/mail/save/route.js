import { userFromRequest, notSignedIn, asUser } from '@/lib/supabaseServer';
import { mailAttachment, MailUnavailable, MAIL_ID } from '@/lib/gmail';
import { attachFile, fileType, MAX_FILE_BYTES } from '@/lib/activityFiles';
import { cleanFileName } from '@/lib/filesAsk';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const extOf = (name) => ((/\.([a-z0-9]{1,8})$/i.exec(name || '') || [])[1] || '').toLowerCase();

/**
 * One of an email's own files — the e-ticket PDF on a booking email —
 * attached to a stop, when the traveller approves the Assistant's proposal.
 *
 * Read from the asker's own Gmail and stored here, server to server, so a
 * file bigger than a response can carry never passes through the page. It is
 * stored with the asker's own session, so the trip's rules decide whether
 * they may attach anything to that stop at all.
 */
export async function POST(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  const db = asUser(req);
  if (!db) return notSignedIn();
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }
  const tripId = String((body && body.tripId) || '');
  const activityId = String((body && body.activityId) || '');
  const id = String((body && body.id) || '');
  const part = String((body && body.part) || '');
  if (!UUID.test(tripId) || !UUID.test(activityId) || !MAIL_ID.test(id) || !/^[0-9.]{1,20}$/.test(part)) {
    return Response.json({ error: 'Which file?' }, { status: 400 });
  }

  let got;
  try {
    got = await mailAttachment(user.id, id, part, { signal: req.signal });
  } catch (e) {
    if (e && e.code === 'reconnect') {
      return Response.json({ error: 'Connect Gmail again in Settings → Connected apps.', code: 'reconnect' }, { status: 409 });
    }
    if (e instanceof MailUnavailable) return Response.json({ error: 'Gmail cannot be read on this app yet.' }, { status: 503 });
    console.error('[gmail] attachment failed:', (e && e.message) || e);
    return Response.json({ error: 'Could not read that email just now.' }, { status: 502 });
  }
  if (!got || !got.bytes.length) return Response.json({ error: 'That file is no longer on the email.' }, { status: 404 });

  const name = cleanFileName(body.name, extOf(got.name)) || cleanFileName(got.name) || 'Attachment';
  const mime = fileType({ name, type: got.mime }) || fileType({ name: got.name, type: got.mime });
  if (!mime) return Response.json({ error: `${got.name} can't be attached.` }, { status: 415 });
  if (got.bytes.length > MAX_FILE_BYTES) return Response.json({ error: `${got.name} is over 20 MB.` }, { status: 413 });

  try {
    const row = await attachFile(db, tripId, activityId, new File([got.bytes], name, { type: mime }));
    return Response.json({ file: row });
  } catch (e) {
    return Response.json({ error: (e && e.message) || `Couldn't attach ${name}.` }, { status: 502 });
  }
}
