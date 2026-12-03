/*
 * The send log (public.notification_log): one row per email, claimed by its
 * key before the email is sent, settled after.
 *
 * Claiming first is what keeps two overlapping runs of the schedule from both
 * sending a briefing. It must not swallow a send that never happened, though:
 * a claim whose send failed is marked `failed` and is claimed again by the
 * next run, up to RETRIES attempts, and a claim left at `sending` by a run
 * that died is taken back once it is STALE.
 *
 * A claim comes with the idempotency key to send under (lib/notify/mailer.js),
 * which closes the one gap left: a run that died after Resend took the email
 * but before the log said so. That takeover sends under the dead attempt's
 * key, so Resend recognises it and does not deliver it twice. A retry after a
 * failure Resend reported gets a key of its own: that email never went, and
 * since a retry is composed afresh (the forecast may have moved), reusing the
 * old key with a changed body would be refused.
 */

export const RETRIES = 3;
const STALE_MS = 10 * 60 * 1000;

/** A database without the tables yet (the SQL not run): not an error, just not set up. */
export function missingTable(error) {
  if (!error) return false;
  return error.code === '42P01' || error.code === 'PGRST205' || error.code === '42703'
    || /does not exist|schema cache/i.test(error.message || '');
}

/**
 * { idem } if this run now owns the send for `key` (idem: the idempotency key
 * to send it under), or null if it does not.
 */
export async function claim(db, { key, user_id, trip_id = null, kind }) {
  const { data, error } = await db.from('notification_log')
    .upsert({ key, user_id, trip_id, kind }, { onConflict: 'key', ignoreDuplicates: true })
    .select('key');
  if (error) throw new Error(error.message);
  if (data && data.length) return { idem: `${key}#1` };

  const { data: row, error: readErr } = await db.from('notification_log')
    .select('status, attempts, updated_at').eq('key', key).maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!row || row.status === 'sent' || row.attempts >= RETRIES) return null;
  const stale = row.status === 'sending' && Date.now() - Date.parse(row.updated_at) > STALE_MS;
  if (row.status !== 'failed' && !stale) return null;

  // Only one run can move it on: the update matches the row as it was read.
  const { data: took, error: takeErr } = await db.from('notification_log')
    .update({ status: 'sending', attempts: row.attempts + 1, error: null, updated_at: new Date().toISOString() })
    .eq('key', key).eq('status', row.status).eq('attempts', row.attempts)
    .select('key');
  if (takeErr) throw new Error(takeErr.message);
  if (!took || !took.length) return null;
  // A dead run's attempt may have gone: send under its key. A reported failure did not.
  return { idem: `${key}#${stale ? row.attempts : row.attempts + 1}` };
}

/** Record how the send went. A failure not worth retrying uses up the attempts. */
export async function settle(db, key, result) {
  const now = new Date().toISOString();
  const patch = result.ok
    ? { status: 'sent', provider_id: result.id || null, error: null, updated_at: now }
    : { status: 'failed', error: String(result.error || 'Failed').slice(0, 300), updated_at: now,
      ...(result.retry ? {} : { attempts: RETRIES }) };
  const { error } = await db.from('notification_log').update(patch).eq('key', key);
  if (error) throw new Error(error.message);
}
