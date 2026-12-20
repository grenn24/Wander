import { aiConfigured, askJson } from '@/lib/ai';
import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import {
  REPLY_SCHEMA, REPLY_SYSTEM, cleanReply, replyPrompt,
} from '@/lib/askReply';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/*
 * The reply the traveller would most likely send next, after an Assistant
 * answer has finished (lib/askReply.js): `{ reply }`, '' when none is obvious.
 * A nicety, so anything going wrong is no reply rather than an error.
 *
 * It reads nothing of the trip: only the last question and its answer, which
 * the page already has. Signed in, and kept to about one per answer (the
 * Assistant allows 40 answers an hour), so it is no free model for anyone.
 */
const WINDOW = 3600 * 1000;
const LIMIT = 60;
const asked = new Map();
function allow(id) {
  const now = Date.now();
  if (asked.size > 1000) {
    asked.forEach((times, who) => {
      if (!times.length || now - times[times.length - 1] >= WINDOW) asked.delete(who);
    });
  }
  const recent = (asked.get(id) || []).filter((t) => now - t < WINDOW);
  const ok = recent.length < LIMIT;
  if (ok) recent.push(now);
  asked.set(id, recent);
  return ok;
}

const none = () => Response.json({ reply: '' });

export async function POST(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  if (!aiConfigured()) return none();

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }
  const question = String((body && body.question) || '').slice(0, 2000);
  const answer = String((body && body.answer) || '').slice(0, 40000);
  if (!answer.trim() || !allow(user.id)) return none();

  try {
    const out = await askJson({
      task: 'askReply',
      schemaName: 'next_reply',
      schema: REPLY_SCHEMA,
      maxTokens: 400,
      system: REPLY_SYSTEM,
      user: replyPrompt({ question, answer }),
    });
    return Response.json({ reply: cleanReply(out && out.reply, question) });
  } catch (e) {
    console.warn('[ai] askReply failed:', (e && e.message) || e);
    return none();
  }
}
