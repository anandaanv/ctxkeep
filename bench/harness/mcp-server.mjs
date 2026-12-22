// Minimal stdio MCP server with one text tool, one structured tool and one failing tool.
import readline from 'node:readline';
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const tool = (name) => ({ name, description: name, inputSchema: { type: 'object', properties: { lines: { type: 'number' } } } });
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const { id, method, params } = JSON.parse(l);
  if (id === undefined) return;
  if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fix', version: '1' } } });
  if (method === 'tools/list') return send({ id, result: { tools: [tool('text'), tool('structured'), tool('fail')] } });
  if (method === 'tools/call') {
    const text = Array.from({ length: params.arguments?.lines ?? 3 }, (_, i) => `mcp line ${i + 1}`).join('\n');
    if (params.name === 'fail') return send({ id, result: { isError: true, content: [{ type: 'text', text: 'mcp failure text' }] } });
    return send({ id, result: { content: [{ type: 'text', text }], ...(params.name === 'structured' ? { structuredContent: { rows: [1, 2, 3], text } } : {}) } });
  }
  send({ id, error: { code: -32601, message: 'no method' } });
});
