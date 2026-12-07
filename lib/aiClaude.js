/**
 * The Claude side of lib/ai.js, used when AI_PROVIDER=anthropic.
 *
 * The rest of the app was written against OpenAI's shapes — chat messages
 * with `image_url` parts, function tools, strict JSON schemas — so this file
 * translates at the edge rather than asking every route to know two APIs.
 * Server-side only, like lib/ai.js: ANTHROPIC_API_KEY is a real secret.
 */
import Anthropic from '@anthropic-ai/sdk';

/*
 * Every request opts into the server-side fallback: when a model declines for
 * policy reasons, the API re-runs the same request on that model's default
 * fallback inside the same call, rather than handing the traveller a refusal.
 * On a model without a fallback it runs as it would have anyway.
 */
export const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

let client = null;
/**
 * One client for the process. `fetch` is looked up on every request rather
 * than captured, so a test that swaps globalThis.fetch sees its requests.
 */
export function claude() {
  if (!client) {
    client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      fetch: (...args) => globalThis.fetch(...args),
    });
  }
  return client;
}

/**
 * OpenAI's reasoning efforts on Claude's scale. Claude has no "none": its
 * least is low, where the model still decides for itself whether a request is
 * worth thinking about, and on the simple ones it barely does.
 */
const EFFORT = {
  none: 'low', minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh',
};
export function claudeEffort(effort) {
  return EFFORT[effort] || '';
}

/**
 * A strict OpenAI schema as Claude's structured outputs take it. Nearly the
 * same language; the difference that matters here is nullable fields, which
 * this app writes as `type: ['string', 'null']` (sometimes with an enum that
 * lists null). Those become an anyOf of the value and null, which both sides
 * read the same way.
 */
export function claudeSchema(node) {
  if (Array.isArray(node)) return node.map(claudeSchema);
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    out[k] = (k === 'properties' || k === '$defs' || k === 'definitions')
      ? Object.fromEntries(Object.entries(v || {}).map(([name, s]) => [name, claudeSchema(s)]))
      : claudeSchema(v);
  }
  const types = Array.isArray(out.type) ? out.type : null;
  if (types && types.includes('null') && types.length > 1) {
    const { description, type, enum: values, ...rest } = out;
    const others = types.filter((t) => t !== 'null');
    const value = {
      ...rest,
      type: others.length === 1 ? others[0] : others,
      ...(values ? { enum: values.filter((x) => x !== null) } : {}),
    };
    return { ...(description ? { description } : {}), anyOf: [value, { type: 'null' }] };
  }
  return out;
}

/** "data:image/png;base64,AAAA" as its two halves, or null for a plain URL. */
function dataUrl(url) {
  const m = String(url || '').match(/^data:([^;,]+);base64,(.*)$/s);
  return m ? { media_type: m[1], data: m[2] } : null;
}

function image(url) {
  const d = dataUrl(url);
  return d
    ? { type: 'image', source: { type: 'base64', media_type: d.media_type, data: d.data } }
    : { type: 'image', source: { type: 'url', url: String(url) } };
}

/**
 * One part of a message, from either OpenAI API's shape — Chat Completions'
 * `text` and `image_url`, or the Responses API's `input_text`, `input_image`
 * and `input_file` — to Claude's. Anything already in Claude's shape passes.
 */
export function claudePart(part) {
  if (typeof part === 'string') return { type: 'text', text: part };
  if (!part || typeof part !== 'object') return null;
  switch (part.type) {
    case 'text':
    case 'input_text':
    case 'output_text':
      return { type: 'text', text: String(part.text || '') };
    case 'image_url':
      return image(part.image_url && (part.image_url.url || part.image_url));
    case 'input_image':
      return image(part.image_url);
    case 'input_file': {
      const d = dataUrl(part.file_data);
      if (d && d.media_type === 'application/pdf') {
        return {
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: d.data },
          ...(part.filename ? { title: String(part.filename).slice(0, 200) } : {}),
        };
      }
      return { type: 'text', text: `[A file, "${part.filename || 'unnamed'}", that could not be read here.]` };
    }
    default:
      return part;
  }
}

/** A message's content: a plain string stays one; parts are translated. */
export function claudeContent(content) {
  if (typeof content === 'string' || content == null) return content || '';
  const parts = (Array.isArray(content) ? content : [content]).map(claudePart).filter(Boolean);
  // Claude refuses an empty text block, which an empty question would make.
  return parts.filter((p) => p.type !== 'text' || p.text);
}

/**
 * A conversation as Claude takes it: each message's content translated, and
 * any assistant turns before the first question dropped — Claude's must open
 * with the user, and a history trimmed to its last few turns may not.
 */
export function claudeMessages(list) {
  const out = (list || []).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: claudeContent(m.content),
  }));
  const first = out.findIndex((m) => m.role === 'user');
  return first < 0 ? [] : out.slice(first);
}

/** A Chat Completions or Responses function tool as a Claude tool. */
/*
 * Never `strict` on Claude, even when the OpenAI definition is. Strict schemas
 * share one budget per request — 16 fields that may be null, 24 optional — and
 * the Assistant's tools alone have 25 nullable fields between them (a 400). A
 * loose tool still follows its schema; every caller cleans the arguments it
 * gets anyway, as it must for a call cut off mid-way.
 */
export function claudeTool(def) {
  const fn = (def && def.function) || def || {};
  return {
    name: fn.name,
    description: fn.description || '',
    input_schema: claudeSchema(fn.parameters || { type: 'object', properties: {} }),
  };
}

/** Claude's limits for strict schemas in one request, summed across them. */
export const STRICT_LIMITS = { unions: 16, optional: 24 };

/**
 * What a schema (already through claudeSchema) costs against STRICT_LIMITS:
 * fields that are an anyOf or a list of types, and properties an object does
 * not require.
 */
export function schemaCost(node) {
  const cost = { unions: 0, optional: 0 };
  const walk = (n) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== 'object') return;
    if (n.anyOf || Array.isArray(n.type)) cost.unions += 1;
    if (n.properties && typeof n.properties === 'object') {
      const required = new Set(Array.isArray(n.required) ? n.required : []);
      cost.optional += Object.keys(n.properties).filter((k) => !required.has(k)).length;
    }
    Object.values(n).forEach(walk);
  };
  walk(node);
  return cost;
}

/** Whether Claude will compile this schema for structured outputs. */
export function fitsStrict(schema) {
  const c = schemaCost(schema);
  return c.unions <= STRICT_LIMITS.unions && c.optional <= STRICT_LIMITS.optional;
}

/** The instruction that stands in for structured outputs when a schema is too big for them. */
export function looseSchemaNote(shape) {
  return 'Answer with one JSON object and nothing else: no words before or after it, no code fence. '
    + 'It must follow this JSON schema, with every property present (null where the schema allows it '
    + `and there is nothing to say):\n${JSON.stringify(shape)}`;
}

/**
 * The JSON object in an answer written without structured outputs: the whole
 * text, or what sits inside a ```json fence, or from the first { to the last }.
 * Throws when there is none.
 */
export function jsonIn(text) {
  const s = String(text || '').trim();
  try { return JSON.parse(s); } catch { /* look inside */ }
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try { return JSON.parse(fenced[1]); } catch { /* keep looking */ }
  }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
  throw new SyntaxError('no JSON object in the answer');
}

/** What a tool gave back, as a tool_result's content: words, or the file itself. */
export function claudeToolOutput(output) {
  if (Array.isArray(output)) return claudeContent(output);
  return String(output == null ? '' : output) || '(nothing)';
}

/** The words of a finished message, joined. */
export function textOf(message) {
  return ((message && message.content) || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

/**
 * A streamed answer as a source for relayStream (lib/aiStream.js): `text`
 * yields the words as they come, `cancel()` closes the connection, which is
 * what stops the model writing (and billing) them. A cancelled answer ends
 * as if it had finished, as the OpenAI stream's does.
 *
 * Opens the request before returning, so a refused key or an unknown model is
 * thrown here, where the route can still answer with an error status.
 */
export async function claudeTextStream({
  model, effort, system, messages, schema = null, maxTokens, signal = null, task = '',
}) {
  // A schema past Claude's strict limits goes in the instructions (see fitsStrict).
  const shape = schema ? claudeSchema(schema) : null;
  const strict = !!shape && fitsStrict(shape);
  const stream = claude().beta.messages.stream({
    ...FALLBACK,
    model,
    max_tokens: maxTokens,
    system: shape && !strict ? [system, looseSchemaNote(shape)].filter(Boolean).join('\n\n') : system,
    messages: claudeMessages(messages),
    ...((effort || strict) ? {
      output_config: {
        ...(effort ? { effort } : {}),
        ...(strict ? { format: { type: 'json_schema', schema: shape } } : {}),
      },
    } : {}),
  }, signal ? { signal } : undefined);
  await stream.withResponse();

  let cancelled = false;
  // Without structured outputs the JSON may come fenced or with a word around
  // it: only what lies from the first { to the last } is passed on, so a
  // reader parsing as it streams sees bare JSON. The rest waits for a later }.
  const loose = !!shape && !strict;
  let begun = !loose;
  let held = '';
  const pass = (t) => {
    if (!loose) return t;
    held += t;
    if (!begun) {
      const a = held.indexOf('{');
      if (a < 0) { held = ''; return ''; }
      held = held.slice(a);
      begun = true;
    }
    const b = held.lastIndexOf('}');
    if (b < 0) return '';
    const out = held.slice(0, b + 1);
    held = held.slice(b + 1);
    return out;
  };
  async function* text() {
    try {
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta' && ev.delta.text) {
          const t = pass(ev.delta.text);
          if (t) yield t;
        }
      }
      const done = await stream.finalMessage();
      if (done.stop_reason !== 'end_turn') {
        console.warn(`[ai] ${task}: Claude stopped with ${done.stop_reason}`);
      }
    } catch (e) {
      if (cancelled || stream.aborted || (signal && signal.aborted)) return;
      throw e;
    }
  }
  return {
    text: text(),
    cancel() { cancelled = true; stream.abort(); },
  };
}
