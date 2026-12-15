// All fixtures below are synthetic and constructed by hand for these tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../docs/transcript.js';

const jsonl = (...rows) => rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n');

// ---- Codex helpers
const ts = '2026-01-01T00:00:00.000Z';
const meta = { timestamp: ts, type: 'session_meta', payload: { id: 'synthetic-session', cwd: '/tmp/x', instructions: 'SECRET BASE INSTRUCTIONS' } };
const ri = (payload) => ({ timestamp: ts, type: 'response_item', payload });
const ev = (payload) => ({ timestamp: ts, type: 'event_msg', payload });
const rUser = (text) => ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
const rAsst = (text) => ri({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
const eUser = (message) => ev({ type: 'user_message', message, images: [] });
const eAsst = (message) => ev({ type: 'agent_message', message });

// ---- Claude helpers
let n = 0;
const base = () => ({ uuid: `u${++n}`, parentUuid: null, sessionId: 'synthetic', timestamp: ts, cwd: '/tmp/x', isSidechain: false });
const cUser = (content, extra = {}) => ({ ...base(), type: 'user', message: { role: 'user', content }, ...extra });
const cAsst = (content, id = `msg_${++n}`, extra = {}) => ({ ...base(), type: 'assistant', message: { id, role: 'assistant', model: 'synthetic-model', content }, ...extra });

test('codex dual stream: deduplicates response_item and event_msg copies', () => {
  const out = parseTranscript(jsonl(
    meta,
    { timestamp: ts, type: 'turn_context', payload: { cwd: '/tmp/x', model: 'm' } },
    rUser('Hello there'),
    eUser('Hello there'),
    ri({ type: 'reasoning', summary: [{ type: 'summary_text', text: 'HIDDEN REASONING' }], encrypted_content: 'x' }),
    ev({ type: 'agent_reasoning', text: 'HIDDEN REASONING' }),
    eAsst('Hi! How can I help?'),
    rAsst('Hi! How can I help?'),
    ev({ type: 'token_count', info: null }),
  ));
  assert.equal(out.source, 'codex');
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'Hello there' },
    { role: 'assistant', text: 'Hi! How can I help?' },
  ]);
});

test('codex filters developer/system, tools, reasoning and injected context', () => {
  const out = parseTranscript(jsonl(
    meta,
    ri({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'DEV PROMPT' }] }),
    ri({ type: 'message', role: 'system', content: [{ type: 'input_text', text: 'SYS PROMPT' }] }),
    rUser('# AGENTS.md instructions for /tmp/x\n\n<INSTRUCTIONS>\nAGENTS SECRET\n</INSTRUCTIONS>'),
    rUser('<user_instructions>\nUSER INSTR SECRET\n</user_instructions>'),
    rUser('<environment_context>\n  <cwd>/tmp/x</cwd>\n</environment_context>'),
    ri({ type: 'message', role: 'user', content: [
      { type: 'input_text', text: '<environment_context>ENV SECRET</environment_context>' },
      { type: 'input_text', text: 'Fix the bug please' },
      { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
    ] }),
    eUser('Fix the bug please'),
    ri({ type: 'function_call', name: 'shell', arguments: '{"command":["ls"]}', call_id: 'c1' }),
    ri({ type: 'function_call_output', call_id: 'c1', output: 'TOOL OUTPUT' }),
    ri({ type: 'custom_tool_call', name: 'apply_patch', input: 'PATCH', call_id: 'c2' }),
    ev({ type: 'exec_command_begin', call_id: 'c1', command: ['ls'] }),
    rAsst('Done.'),
    { timestamp: ts, type: 'compacted', payload: { message: 'COMPACT SUMMARY', replacement_history: [] } },
  ));
  assert.equal(out.source, 'codex');
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'Fix the bug please' },
    { role: 'assistant', text: 'Done.' },
  ]);
  const all = JSON.stringify(out);
  for (const secret of ['DEV', 'SYS', 'SECRET', 'TOOL OUTPUT', 'PATCH', 'COMPACT', 'image']) {
    assert.ok(!all.includes(secret), `leaked ${secret}`);
  }
});

test('codex keeps genuine user repeats in dual stream', () => {
  const out = parseTranscript(jsonl(
    meta,
    rUser('continue'), eUser('continue'),
    eAsst('ok 1'), rAsst('ok 1'),
    rUser('continue'), eUser('continue'),
    eAsst('ok 2'), rAsst('ok 2'),
  ));
  assert.deepEqual(out.messages.map((m) => m.text), ['continue', 'ok 1', 'continue', 'ok 2']);
});

test('codex single stream: response_item only and event_msg only', () => {
  const onlyR = parseTranscript(jsonl(meta, rUser('a'), rAsst('b'), rUser('a'), rAsst('b')));
  assert.deepEqual(onlyR.messages.map((m) => `${m.role}:${m.text}`), ['user:a', 'assistant:b', 'user:a', 'assistant:b']);
  const onlyE = parseTranscript(jsonl(meta, eUser('x'), eAsst('y'), eUser('x')));
  assert.equal(onlyE.source, 'codex');
  assert.deepEqual(onlyE.messages.map((m) => `${m.role}:${m.text}`), ['user:x', 'assistant:y', 'user:x']);
});

test('codex mixed streams with partial gaps keep union in order', () => {
  const out = parseTranscript(jsonl(
    meta,
    rUser('q1'), eUser('q1'),
    rAsst('a1'), // no agent_message
    eUser('q2'), // no response_item
    eAsst('a2'), rAsst('a2'),
    rUser('q3'), eUser('q3'),
    eUser('q3'), // user genuinely repeats; only event stream has it
    eAsst('a3'),
  ));
  assert.deepEqual(out.messages.map((m) => m.text), ['q1', 'a1', 'q2', 'a2', 'q3', 'q3', 'a3']);
});

test('codex user_message with non-plain kind is skipped', () => {
  const out = parseTranscript(jsonl(
    meta,
    ev({ type: 'user_message', message: 'INJECTED', kind: 'environment_context' }),
    eUser('real'),
  ));
  assert.deepEqual(out.messages, [{ role: 'user', text: 'real' }]);
});

test('codex legacy top-level format', () => {
  const out = parseTranscript(jsonl(
    { id: 'synthetic', timestamp: ts, instructions: 'LEGACY INSTR' },
    { record_type: 'state' },
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'legacy q' }] },
    { type: 'reasoning', summary: [] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'legacy a' }] },
  ));
  assert.equal(out.source, 'codex');
  assert.deepEqual(out.messages.map((m) => m.text), ['legacy q', 'legacy a']);
});

test('claude: extracts string and text-block content, skips tools/thinking', () => {
  const out = parseTranscript(jsonl(
    { type: 'summary', summary: 'SUMMARY TITLE', leafUuid: 'u0' },
    cUser('What is 2+2?'),
    cAsst([{ type: 'thinking', thinking: 'HIDDEN THOUGHT', signature: 's' }], 'msg_A'),
    cAsst([{ type: 'text', text: 'Let me check.' }], 'msg_A'),
    cAsst([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'TOOL INPUT' } }], 'msg_A'),
    cUser([{ type: 'tool_result', tool_use_id: 't1', content: 'TOOL RESULT' }], { toolUseResult: { stdout: 'TOOL RESULT' } }),
    cAsst([{ type: 'text', text: 'It is 4.' }], 'msg_B'),
    { type: 'file-history-snapshot', messageId: 'x', snapshot: {} },
  ));
  assert.equal(out.source, 'claude');
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'What is 2+2?' },
    { role: 'assistant', text: 'Let me check.' },
    { role: 'assistant', text: 'It is 4.' },
  ]);
  const all = JSON.stringify(out);
  for (const secret of ['HIDDEN', 'TOOL', 'SUMMARY']) assert.ok(!all.includes(secret), `leaked ${secret}`);
});

test('claude: merges streamed blocks of one message and drops exact duplicate lines', () => {
  const out = parseTranscript(jsonl(
    cUser('hi'),
    cAsst([{ type: 'text', text: 'Part one.' }], 'msg_S'),
    cAsst([{ type: 'text', text: 'Part one.' }], 'msg_S'),
    cAsst([{ type: 'text', text: 'Part two.' }], 'msg_S'),
  ));
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'hi' },
    { role: 'assistant', text: 'Part one.\n\nPart two.' },
  ]);
});

test('claude: filters meta, system, sidechain, synthetic, command and reminder injections', () => {
  const out = parseTranscript(jsonl(
    { ...base(), type: 'system', content: 'SYSTEM NOTE', level: 'info' },
    cUser('Caveat: The messages below were generated by the user while running local commands. DO NOT respond', { isMeta: true }),
    cUser('<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>'),
    cUser('<local-command-stdout>LOCAL OUT</local-command-stdout>'),
    cUser([{ type: 'text', text: '<system-reminder>REMINDER</system-reminder>' }, { type: 'text', text: 'Real question' }]),
    cUser('Inline<system-reminder>INLINE REMINDER</system-reminder> text'),
    cUser('SIDECHAIN PROMPT', { isSidechain: true }),
    cAsst([{ type: 'text', text: 'SIDECHAIN REPLY' }], 'msg_side', { isSidechain: true }),
    cUser('COMPACT SUMMARY', { isCompactSummary: true }),
    cAsst([{ type: 'text', text: 'No response requested.' }], 'msg_syn', { message: { id: 'msg_syn', role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'SYNTH' }] } }),
    cAsst([{ type: 'text', text: 'API ERR' }], 'msg_err', { isApiErrorMessage: true }),
    cUser('[Request interrupted by user]'),
    cAsst([{ type: 'redacted_thinking', data: 'REDACTED' }, { type: 'text', text: 'Answer' }], 'msg_ok'),
  ));
  assert.equal(out.source, 'claude');
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'Real question' },
    { role: 'user', text: 'Inline text' },
    { role: 'assistant', text: 'Answer' },
  ]);
});

test('claude keeps genuine repeated user messages', () => {
  const out = parseTranscript(jsonl(cUser('again'), cAsst([{ type: 'text', text: 'ok' }]), cUser('again')));
  assert.deepEqual(out.messages.map((m) => m.text), ['again', 'ok', 'again']);
});

test('bad lines are skipped without throwing', () => {
  const out = parseTranscript(jsonl(
    '﻿' + JSON.stringify(meta),
    '{not json',
    '[1,2,3]',
    'null',
    '42',
    rUser('survives'),
    '{"timestamp":"t","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_te',
    ri({ type: 'message', role: 'assistant', content: 'plain string content' }),
    ri({ type: 'message', role: 'assistant', content: [null, 5, { type: 'output_text', text: 7 }] }),
    ri(null),
    ev({ type: 'agent_message' }),
  ).replace(/\n/g, '\r\n'));
  assert.equal(out.source, 'codex');
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'survives' },
    { role: 'assistant', text: 'plain string content' },
  ]);
});

test('unknown or invalid input', () => {
  for (const input of [undefined, null, 42, {}, '', '   \n\n', 'hello world', '{"a":1}\n{"b":2}', '{bad']) {
    assert.deepEqual(parseTranscript(input), { source: 'unknown', messages: [] });
  }
});

test('claude message with malformed content is ignored', () => {
  const out = parseTranscript(jsonl(
    cUser(null),
    cUser([{ type: 'text' }, { type: 'text', text: '   ' }]),
    { ...base(), type: 'user', message: 'not an object' },
    cUser('fine'),
  ));
  assert.equal(out.source, 'claude');
  assert.deepEqual(out.messages, [{ role: 'user', text: 'fine' }]);
});

// ---------------------------------------------------------------- regressions

const noPrivate = (out) => assert.ok(!JSON.stringify(out).includes('PRIVATE'), `leaked PRIVATE: ${JSON.stringify(out)}`);

test('claude: injected spans mixed into one string are stripped, visible text kept', () => {
  const out = parseTranscript(jsonl(
    cUser('<system-reminder>PRIVATE</system-reminder>\nReal question one?'),
    cUser('Real question two?\n<local-command-stdout>PRIVATE</local-command-stdout>'),
    cUser('Real question three?\n<system-reminder>PRIVATE unterminated'),
    cUser('<teammate-message teammate_id=peer>PRIVATE</teammate-message>'),
    cUser([{ type: 'text', text: 'Block text\n<teammate-message teammate_id="p">PRIVATE</teammate-message>\nafter' }]),
    cUser('How do I parse the `<system-reminder>` tag in my code?'),
    cUser('Example:\n```xml\n<system-reminder>sample</system-reminder>\n```'),
  ));
  noPrivate(out);
  assert.deepEqual(out.messages.map((m) => m.text), [
    'Real question one?',
    'Real question two?',
    'Real question three?',
    'Block text\n\nafter',
    'How do I parse the `<system-reminder>` tag in my code?',
    'Example:\n```xml\n<system-reminder>sample</system-reminder>\n```',
  ]);
});

test('codex: injected spans sharing a string with real text, subagent notification', () => {
  const out = parseTranscript(jsonl(
    meta,
    rUser('<environment_context>\n<cwd>PRIVATE</cwd>\n</environment_context>\nFirst real ask'),
    eUser('First real ask'),
    rUser('Second real ask\n<environment_context><cwd>PRIVATE</cwd></environment_context>'),
    rUser('<subagent_notification>PRIVATE</subagent_notification>'),
    rUser('Third ask\n<subagent_notification>PRIVATE</subagent_notification>'),
    rUser('Fourth ask <environment_context>PRIVATE unterminated'),
    rUser('# AGENTS.md instructions for /tmp/x\n\n<INSTRUCTIONS>\nPRIVATE\n</INSTRUCTIONS>\nFifth ask'),
    rUser('Mentioning `<environment_context>` in code is fine'),
  ));
  noPrivate(out);
  assert.deepEqual(out.messages.map((m) => m.text), [
    'First real ask',
    'Second real ask',
    'Third ask',
    'Fourth ask',
    'Fifth ask',
    'Mentioning `<environment_context>` in code is fine',
  ]);
});

test('codex: IDE context wrapper keeps only the final request and dedupes with event_msg', () => {
  const ide = [
    '# Context from my IDE setup:',
    '',
    '## Active file: src/PRIVATE.js',
    '',
    '## Open tabs:',
    '- PRIVATE.js: src/PRIVATE.js',
    '',
    '## My request for Codex:',
    'Please refactor this function',
  ].join('\n');
  const out = parseTranscript(jsonl(meta, rUser(ide), eUser(ide), eAsst('Sure.'), rAsst('Sure.')));
  noPrivate(out);
  assert.deepEqual(out.messages, [
    { role: 'user', text: 'Please refactor this function' },
    { role: 'assistant', text: 'Sure.' },
  ]);
  // Event stream holding only the bare request still deduplicates.
  const out2 = parseTranscript(jsonl(meta, rUser(ide), eUser('Please refactor this function')));
  assert.deepEqual(out2.messages, [{ role: 'user', text: 'Please refactor this function' }]);
  // IDE context with no request section yields nothing.
  const out3 = parseTranscript(jsonl(meta, rUser('# Context from my IDE setup:\n\n## Active file: PRIVATE.js')));
  noPrivate(out3);
  assert.deepEqual(out3.messages, []);
});

test('codex: hidden / analysis / tool-directed messages are dropped', () => {
  const out = parseTranscript(jsonl(
    meta,
    ri({ type: 'message', role: 'assistant', channel: 'analysis', content: [{ type: 'output_text', text: 'PRIVATE analysis' }] }),
    ri({ type: 'message', role: 'assistant', hidden: true, content: [{ type: 'output_text', text: 'PRIVATE hidden' }] }),
    ri({ type: 'message', role: 'assistant', recipient: 'functions.exec', content: [{ type: 'output_text', text: 'PRIVATE tool' }] }),
    ri({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'PRIVATE part', hidden: true }, { type: 'output_text', text: 'Visible part' }] }),
    { ...ri({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'PRIVATE outer' }] }), hidden: true },
    ev({ type: 'agent_message', message: 'PRIVATE event', channel: 'analysis' }),
    ri({ type: 'message', role: 'assistant', channel: 'final', content: [{ type: 'output_text', text: 'Final answer' }] }),
    ri({ type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Normal reply' }] }),
  ));
  noPrivate(out);
  assert.deepEqual(out.messages.map((m) => m.text), ['Visible part', 'Final answer', 'Normal reply']);
});

test('claude: isHidden records, hidden messages and hidden blocks are dropped', () => {
  const out = parseTranscript(jsonl(
    cUser('PRIVATE top-level hidden', { isHidden: true }),
    cAsst([{ type: 'text', text: 'PRIVATE block', hidden: true }, { type: 'text', text: 'Shown' }], 'msg_h1'),
    { ...base(), type: 'assistant', message: { id: 'msg_h2', role: 'assistant', model: 'm', hidden: true, content: [{ type: 'text', text: 'PRIVATE msg' }] } },
    cUser('Normal user'),
  ));
  noPrivate(out);
  assert.deepEqual(out.messages.map((m) => m.text), ['Shown', 'Normal user']);
});

test('codex: copy far beyond a long run of response items is deduped and later matching continues', () => {
  const rows = [meta];
  for (let i = 1; i <= 66; i++) rows.push(i % 2 ? rUser(`u${i}`) : rAsst(`a${i}`));
  rows.push(eAsst('a66'));
  rows.push(rUser('next'), eUser('next'), eAsst('reply'), rAsst('reply'));
  rows.push(rUser('next'), eUser('next')); // genuine repeat
  const out = parseTranscript(jsonl(...rows));
  const texts = out.messages.map((m) => m.text);
  const expected = [];
  for (let i = 1; i <= 66; i++) expected.push(i % 2 ? `u${i}` : `a${i}`);
  expected.push('next', 'reply', 'next');
  assert.deepEqual(texts, expected);
});

test('codex: large dual stream stays linear-ish and correct', () => {
  const rows = [meta];
  const N = 5000;
  for (let i = 0; i < N; i++) {
    rows.push(rUser(`q${i % 7}`), eUser(`q${i % 7}`), eAsst(`a${i}`), rAsst(`a${i}`));
  }
  const t0 = Date.now();
  const out = parseTranscript(jsonl(...rows));
  assert.ok(Date.now() - t0 < 2000, 'too slow');
  assert.equal(out.messages.length, 2 * N);
  assert.equal(out.messages[14].text, 'q0');
});

test('unknown: generic message lines without Codex markers are not adopted', () => {
  const generic = jsonl({ type: 'message', role: 'user', content: [{ type: 'text', text: 'PRIVATE' }] });
  assert.deepEqual(parseTranscript(generic), { source: 'unknown', messages: [] });
  const generic2 = jsonl(
    { type: 'message', role: 'user', content: [{ type: 'text', text: 'PRIVATE' }] },
    { type: 'message', role: 'assistant', content: 'PRIVATE' },
  );
  assert.deepEqual(parseTranscript(generic2), { source: 'unknown', messages: [] });
});

// ---------------------------------------------------------------- round 3 regressions

test('injected blocks containing fenced code are fully removed (Codex)', () => {
  const agents = '# AGENTS.md instructions for /demo\n\n<INSTRUCTIONS>\nPRIVATE\n```txt\nPRIVATE\n```\nPRIVATE\n</INSTRUCTIONS>\nHello';
  const shell = '<user_shell_command>\n```sh\nPRIVATE\n```\nPRIVATE\n</user_shell_command>\nHello';
  const unclosed = 'Hello\n<environment_context>\n```\nPRIVATE\n```\nPRIVATE';
  for (const text of [agents, shell, unclosed]) {
    const out = parseTranscript(jsonl(meta, rUser(text)));
    noPrivate(out);
    assert.deepEqual(out.messages, [{ role: 'user', text: 'Hello' }], text);
  }
});

test('injected blocks containing fenced code are fully removed (Claude)', () => {
  const out = parseTranscript(jsonl(
    cUser('<system-reminder>\n```js\nPRIVATE\n```\nPRIVATE\n</system-reminder>\nHello'),
    cUser('Hi\n<system-reminder>\n```\nPRIVATE'),
  ));
  noPrivate(out);
  assert.deepEqual(out.messages.map((m) => m.text), ['Hello', 'Hi']);
});

test('tag examples in normal inline or fenced code are still kept', () => {
  const fenced = 'See:\n```xml\n<system-reminder>example</system-reminder>\n```\nend';
  const inline = 'Use `<user_shell_command>` here';
  const claude = parseTranscript(jsonl(cUser(fenced), cUser('Use `<system-reminder>` here')));
  assert.deepEqual(claude.messages.map((m) => m.text), [fenced, 'Use `<system-reminder>` here']);
  const codex = parseTranscript(jsonl(meta, rUser(fenced.replace(/system-reminder/g, 'environment_context')), rUser(inline)));
  assert.deepEqual(codex.messages.map((m) => m.text), [fenced.replace(/system-reminder/g, 'environment_context'), inline]);
});

test('nested same-name injected tags are removed as a whole', () => {
  const nested = '<system-reminder>outer<system-reminder>PRIVATE</system-reminder>PRIVATE</system-reminder>\nHello';
  const c = parseTranscript(jsonl(cUser(nested)));
  noPrivate(c);
  assert.deepEqual(c.messages, [{ role: 'user', text: 'Hello' }]);
  const x = parseTranscript(jsonl(meta, rUser(nested.replace(/system-reminder/g, 'INSTRUCTIONS'))));
  noPrivate(x);
  assert.deepEqual(x.messages, [{ role: 'user', text: 'Hello' }]);
});

test('injected block spanning adjacent text blocks of one message is removed', () => {
  const c = parseTranscript(jsonl(cUser([
    { type: 'text', text: 'Before' },
    { type: 'text', text: '<system-reminder>partial' },
    { type: 'text', text: 'PRIVATE</system-reminder>\nHello' },
  ])));
  noPrivate(c);
  assert.deepEqual(c.messages, [{ role: 'user', text: 'Before\n\nHello' }]);
  const x = parseTranscript(jsonl(meta, ri({ type: 'message', role: 'user', content: [
    { type: 'input_text', text: '<INSTRUCTIONS>partial' },
    { type: 'input_text', text: 'PRIVATE</INSTRUCTIONS>\nHello' },
  ] }), eUser('Hello')));
  noPrivate(x);
  assert.deepEqual(x.messages, [{ role: 'user', text: 'Hello' }]);
  // State does not leak into the next message.
  const y = parseTranscript(jsonl(cUser('<system-reminder>PRIVATE'), cUser('Next message')));
  noPrivate(y);
  assert.deepEqual(y.messages, [{ role: 'user', text: 'Next message' }]);
});

test('phase=analysis and isMeta markers hide messages; commentary/final_answer kept', () => {
  const x = parseTranscript(jsonl(
    meta,
    ri({ type: 'message', role: 'assistant', phase: 'analysis', content: [{ type: 'output_text', text: 'PRIVATE phase' }] }),
    ri({ type: 'message', role: 'user', isMeta: true, content: [{ type: 'input_text', text: 'PRIVATE meta' }] }),
    { ...rUser('PRIVATE outer meta'), isMeta: true },
    ri({ type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Working on it' }] }),
    ri({ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Done' }] }),
  ));
  noPrivate(x);
  assert.deepEqual(x.messages.map((m) => m.text), ['Working on it', 'Done']);
  const c = parseTranscript(jsonl(
    { ...base(), type: 'user', message: { role: 'user', isMeta: true, content: 'PRIVATE inner meta' } },
    cUser('Visible'),
  ));
  noPrivate(c);
  assert.deepEqual(c.messages, [{ role: 'user', text: 'Visible' }]);
});
