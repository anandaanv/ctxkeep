// Scripted stand-in for the Anthropic Messages API. Drives the real `claude`
// binary with no key and records exactly what the harness sends to the model.
// usage: node mock-anthropic.mjs <port> <script.json> <requests.jsonl>
// script.json: [{name, input} | {parallel:[{name,input},...]}, ...]
import http from 'node:http';
import fs from 'node:fs';
const [port, scriptFile, outFile] = process.argv.slice(2);
const steps = JSON.parse(fs.readFileSync(scriptFile, 'utf8'));
let n = 0;
http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    if (!req.url.startsWith('/v1/messages')) { res.writeHead(404).end('{}'); return; }
    if (req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}'); return; }
    const body = JSON.parse(b);
    fs.appendFileSync(outFile, JSON.stringify(body) + '\n');
    // Side calls (titles, classifiers) carry no tools; do not spend a step on them.
    const step = body.tools?.length ? steps[n++] : undefined;
    const uses = step ? (step.parallel ?? [step]) : [];
    const content = uses.length
      ? uses.map((u, i) => ({ type: 'tool_use', id: `toolu_mock_${n}_${i}`, name: u.name, input: u.input }))
      : [{ type: 'text', text: 'done' }];
    const usage = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 };
    const msg = { id: `msg_mock_${Date.now()}_${n}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: uses.length ? 'tool_use' : 'end_turn', stop_sequence: null, usage };
    if (!body.stream) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(msg)); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    ev('message_start', { message: { ...msg, content: [], stop_reason: null } });
    content.forEach((c, index) => {
      if (c.type === 'text') {
        ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
        ev('content_block_delta', { index, delta: { type: 'text_delta', text: c.text } });
      } else {
        ev('content_block_start', { index, content_block: { ...c, input: {} } });
        ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
      }
      ev('content_block_stop', { index });
    });
    ev('message_delta', { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage });
    ev('message_stop', {});
    res.end();
  });
}).listen(Number(port), '127.0.0.1');
