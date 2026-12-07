import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aiProvider, aiModel, aiEffort, aiConfigured, askJson, aiTextStream,
} from '../lib/ai.js';
import {
  claudeSchema, claudeContent, claudeTool, claudeToolOutput, claudeEffort, claudeMessages,
  schemaCost, fitsStrict, jsonIn,
} from '../lib/aiClaude.js';
import { relayStream } from '../lib/aiStream.js';

/** Runs `fn` with these environment variables, then puts them back. */
async function withEnv(vars, fn) {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.entries(vars).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  try {
    return await fn();
  } finally {
    Object.entries(was).forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  }
}

/** A Messages API event stream, as the SDK reads it off the wire. */
function sse(events) {
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const start = { type: 'message_start', message: {
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [],
  stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 },
} };
const textAnswer = (text) => [
  start,
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  ...text.match(/.{1,5}/gs).map((t) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } },
  { type: 'message_stop' },
];

test('AI_PROVIDER picks the provider, and the provider picks the models', async () => {
  await withEnv({ AI_PROVIDER: undefined, OPENAI_MODEL: undefined, ANTHROPIC_MODEL: undefined }, () => {
    assert.equal(aiProvider(), 'openai');
    assert.equal(aiModel('plan'), 'gpt-5.5');
  });
  for (const name of ['anthropic', 'Claude', ' ANTHROPIC ']) {
    // eslint-disable-next-line no-await-in-loop
    await withEnv({ AI_PROVIDER: name, ANTHROPIC_MODEL: undefined }, () => {
      assert.equal(aiProvider(), 'anthropic', name);
      assert.equal(aiModel('plan'), 'claude-opus-5-5');
      assert.equal(aiModel('tripAsk'), 'claude-opus-5-5');
      assert.equal(aiModel('parse'), 'claude-haiku-5-5');
      assert.equal(aiModel('packing'), 'claude-haiku-5-5');
    });
  }
  await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_MODEL: 'claude-sonnet-5-5' }, () => {
    assert.equal(aiModel('parse'), 'claude-sonnet-5-5', 'ANTHROPIC_MODEL overrides the fast tier');
    assert.equal(aiModel('plan'), 'claude-opus-5-5', 'and only the fast tier');
  });
});

test('OpenAI efforts land on Claude\'s scale, which has no "none"', async () => {
  assert.equal(claudeEffort('none'), 'low');
  assert.equal(claudeEffort('minimal'), 'low');
  assert.equal(claudeEffort('medium'), 'medium');
  assert.equal(claudeEffort('extreme'), '');
  await withEnv({ AI_PROVIDER: 'anthropic' }, () => {
    assert.equal(aiEffort('parse'), 'low');
    assert.equal(aiEffort('plan'), 'low');
    assert.equal(aiEffort('tripAsk'), 'medium');
  });
});

test('each provider asks for its own key', async () => {
  await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-x', OPENAI_API_KEY: undefined }, () => {
    assert.equal(aiConfigured(), true);
    assert.equal(aiConfigured('openai'), false, 'transcription still needs OpenAI');
  });
  await withEnv({ AI_PROVIDER: undefined, ANTHROPIC_API_KEY: 'sk-ant-x', OPENAI_API_KEY: undefined }, () => {
    assert.equal(aiConfigured(), false);
  });
});

test('nullable fields become an anyOf Claude reads', () => {
  const out = claudeSchema({
    type: 'object',
    additionalProperties: false,
    required: ['a', 'b', 'c'],
    properties: {
      a: { type: ['string', 'null'], description: 'HH:MM or null' },
      b: { type: ['string', 'null'], enum: ['walk', 'train', null] },
      c: { type: 'array', items: { type: 'object', properties: { d: { type: ['integer', 'null'] } } } },
    },
  });
  assert.deepEqual(out.properties.a, { description: 'HH:MM or null', anyOf: [{ type: 'string' }, { type: 'null' }] });
  assert.deepEqual(out.properties.b, { anyOf: [{ type: 'string', enum: ['walk', 'train'] }, { type: 'null' }] });
  assert.deepEqual(out.properties.c.items.properties.d, { anyOf: [{ type: 'integer' }, { type: 'null' }] });
  assert.equal(out.additionalProperties, false);
  assert.deepEqual(out.required, ['a', 'b', 'c']);
});

test('OpenAI message parts and tools are translated to Claude\'s', () => {
  assert.equal(claudeContent('hi'), 'hi');
  assert.deepEqual(claudeContent([
    { type: 'text', text: 'Read this' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA', detail: 'high' } },
    { type: 'input_image', image_url: 'https://example.com/a.jpg' },
    { type: 'input_file', filename: 'ticket.pdf', file_data: 'data:application/pdf;base64,JVBE' },
    { type: 'input_text', text: '' },
  ]), [
    { type: 'text', text: 'Read this' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'image', source: { type: 'url', url: 'https://example.com/a.jpg' } },
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBE' }, title: 'ticket.pdf' },
  ]);
  const params = { type: 'object', additionalProperties: false, required: ['q'], properties: { q: { type: 'string' } } };
  // Never strict on Claude: strict schemas share a small budget per request.
  const want = { name: 'search_email', description: 'd', input_schema: params };
  // Chat Completions' shape and the Responses API's.
  assert.deepEqual(claudeTool({ type: 'function', function: { name: 'search_email', description: 'd', parameters: params, strict: true } }), want);
  assert.deepEqual(claudeTool({ type: 'function', name: 'search_email', description: 'd', parameters: params, strict: true }), want);
  assert.equal(claudeToolOutput(''), '(nothing)');
  // A history trimmed to its last turns may open with an answer; Claude's must open with a question.
  assert.deepEqual(claudeMessages([
    { role: 'assistant', content: 'Earlier answer' },
    { role: 'user', content: 'Next question' },
    { role: 'assistant', content: 'Its answer' },
  ]), [{ role: 'user', content: 'Next question' }, { role: 'assistant', content: 'Its answer' }]);
});

test('askJson on Claude asks for strict JSON, runs a tool, and hands back the whole turn', async () => {
  const sent = [];
  const replies = [
    [
      start,
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'search_email', input: {} } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"query":' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"hotel Osaka"}' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } },
      { type: 'message_stop' },
    ],
    textAnswer('{"emails":["m1"]}'),
  ];
  const was = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
    return sse(replies[sent.length - 1]);
  };
  const ran = [];
  try {
    const out = await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test', NODE_ENV: 'production' }, () => askJson({
      task: 'mailFind',
      system: 'Find the emails.',
      user: 'The hotel in Osaka',
      schemaName: 'emails_found',
      schema: { type: 'object', additionalProperties: false, required: ['emails'], properties: { emails: { type: 'array', items: { type: 'string' } } } },
      maxTokens: 2000,
      tools: {
        defs: [{ type: 'function', function: { name: 'search_email', description: 'd', parameters: { type: 'object', properties: { query: { type: 'string' } } }, strict: true } }],
        run: async (name, args) => { ran.push([name, JSON.parse(args)]); return 'Email m1: Hotel Osaka booking'; },
        most: 3,
      },
    }));
    assert.deepEqual(out, { emails: ['m1'] });
  } finally {
    globalThis.fetch = was;
  }
  assert.deepEqual(ran, [['search_email', { query: 'hotel Osaka' }]]);
  assert.equal(sent.length, 2);
  assert.match(sent[0].url, /\/v1\/messages/);
  const [first, second] = sent.map((s) => s.body);
  assert.equal(first.model, 'claude-haiku-5-5');
  assert.equal(first.system, 'Find the emails.');
  assert.equal(first.output_config.effort, 'low');
  assert.equal(first.output_config.format.type, 'json_schema');
  assert.equal(first.fallbacks, 'default');
  assert.equal(first.tools[0].name, 'search_email');
  assert.deepEqual(first.tool_choice, { type: 'auto', disable_parallel_tool_use: true });
  // The same tools on the second request: changing them would invalidate the thinking.
  assert.deepEqual(second.tools, first.tools);
  assert.equal(second.messages.length, 3);
  assert.deepEqual(second.messages[1].content.map((b) => b.type), ['thinking', 'tool_use'], 'its turn goes back whole');
  assert.deepEqual(second.messages[2].content, [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Email m1: Hotel Osaka booking' }]);
});

test('a schema past Claude\'s strict limits is counted, and its answer still read', () => {
  const nullable = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, { type: ['string', 'null'] }]));
  const of = (props, required = Object.keys(props)) => claudeSchema({ type: 'object', additionalProperties: false, required, properties: props });
  assert.deepEqual(schemaCost(of(nullable(3))), { unions: 3, optional: 0 });
  assert.equal(fitsStrict(of(nullable(16))), true);
  assert.equal(fitsStrict(of(nullable(17))), false, '17 nullable fields: a 400 on Claude');
  const plain = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`p${i}`, { type: 'string' }]));
  assert.equal(fitsStrict(of(plain, [])), false, '25 optional fields: a 400 on Claude');
  assert.deepEqual(jsonIn('{"a":1}'), { a: 1 });
  assert.deepEqual(jsonIn('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(jsonIn('Here it is: {"a":{"b":2}} — done.'), { a: { b: 2 } });
  assert.throws(() => jsonIn('no object here'));
});

test('askJson on Claude with a big schema puts it in the instructions instead', async () => {
  const sent = [];
  const was = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return sse(textAnswer('```json\n{"f0":"x"}\n```'));
  };
  const props = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, { type: ['string', 'null'] }]));
  try {
    const out = await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test', NODE_ENV: 'production' }, () => askJson({
      task: 'parse',
      system: 'Read it.',
      user: 'A booking',
      schemaName: 'big',
      schema: { type: 'object', additionalProperties: false, required: Object.keys(props), properties: props },
      maxTokens: 2000,
    }));
    assert.deepEqual(out, { f0: 'x' });
  } finally {
    globalThis.fetch = was;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].output_config.format, undefined, 'no structured outputs: Claude would refuse the schema');
  assert.match(sent[0].system, /^Read it\.\n\nAnswer with one JSON object/);
  assert.match(sent[0].system, /"f19"/);
});

test('a streamed Claude answer relays its words', async () => {
  const was = globalThis.fetch;
  globalThis.fetch = async () => sse(textAnswer('Kyoto in spring is busy.'));
  try {
    const source = await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' }, () => aiTextStream({
      task: 'ask', system: 'Answer.', messages: [{ role: 'user', content: 'Is Kyoto busy?' }], maxTokens: 4000,
    }));
    const stream = relayStream(source, async ({ text, send }) => {
      for await (const chunk of text) send(chunk);
    });
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let out = '';
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      out += decoder.decode(value, { stream: true });
    }
    assert.equal(out, 'Kyoto in spring is busy.');
  } finally {
    globalThis.fetch = was;
  }
});

test('a streamed answer to a big schema passes on bare JSON only', async () => {
  const was = globalThis.fetch;
  let body = null;
  globalThis.fetch = async (url, init) => {
    body = JSON.parse(init.body);
    return sse(textAnswer('Here you go:\n```json\n{"days":[{"n":1},{"n":2}]}\n```\nEnjoy!'));
  };
  const props = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, { type: ['string', 'null'] }]));
  try {
    const source = await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' }, () => aiTextStream({
      task: 'plan', system: 'Plan.', messages: [{ role: 'user', content: 'Kyoto' }], maxTokens: 4000,
      schema: { type: 'object', additionalProperties: false, required: Object.keys(props), properties: props },
    }));
    let out = '';
    for await (const chunk of source.text) out += chunk;
    assert.equal(out, '{"days":[{"n":1},{"n":2}]}');
    assert.equal(body.output_config.format, undefined);
    assert.match(body.system, /Answer with one JSON object/);
  } finally {
    globalThis.fetch = was;
  }
});

test('a cancelled Claude answer ends quietly, and closes the connection', async () => {
  const was = globalThis.fetch;
  let closed = false;
  globalThis.fetch = async (url, init) => {
    const encoder = new TextEncoder();
    const first = [start, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Day one' } }];
    // Writes a little, then never finishes, as a long answer would not have yet.
    // Aborting the request errors its body, as Node's fetch does.
    const body = new ReadableStream({
      start(c) {
        c.enqueue(encoder.encode(first.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')));
        init.signal.addEventListener('abort', () => { closed = true; c.error(new DOMException('aborted', 'AbortError')); });
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const source = await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test' }, () => aiTextStream({
      task: 'plan', system: 'Plan.', messages: [{ role: 'user', content: 'Kyoto' }], maxTokens: 32000,
    }));
    const got = [];
    for await (const chunk of source.text) {
      got.push(chunk);
      source.cancel();
    }
    assert.deepEqual(got, ['Day one']);
    assert.equal(closed, true);
  } finally {
    globalThis.fetch = was;
  }
});

test('a refused Claude request fails before anything is streamed', async () => {
  const was = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } });
  try {
    await withEnv({ AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-bad' }, () => assert.rejects(
      aiTextStream({ task: 'ask', system: 'Answer.', messages: [{ role: 'user', content: 'Hi' }], maxTokens: 100 }),
      /401.*claude-opus-5-5/,
    ));
  } finally {
    globalThis.fetch = was;
  }
});
