// A stand-in for `claude -p --input-format stream-json --output-format stream-json`: it reads one JSON prompt per line
// and answers with the events the real CLI prints, scripted by the words in the prompt. Used by claude-cli.test.ts.
import { createInterface } from 'node:readline';

const out = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
let cost = 0;
let turn = 0;
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const text = JSON.parse(line).message.content;
  if (turn === 0) out({ type: 'system', subtype: 'init', model: 'fake-model-1' });
  turn++;
  if (text.includes('crash')) process.exit(3);
  if (text.includes('hang')) {
    // one line, so a test can stop the run once it is under way instead of after a guessed delay
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Thinking.' }] } });
    return;
  }
  const id = `toolu_${turn}`;
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Looking at the film.' }] } });
  // the real CLI first loads a deferred tool with a tool search: that call is not one of the editor's tools
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `search_${turn}`, name: 'ToolSearch', input: { query: 'select:x' } }] } });
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `search_${turn}`, content: [{ type: 'tool_reference', tool_name: 'x' }] }] } });
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'mcp__mml-editor__studio_scene_set', input: { scene: 's01', title: 'x' } }] } });
  const refused = text.includes('refuse');
  out({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: [{ type: 'text', text: JSON.stringify({ success: !refused, message: refused ? 'Refused: the film moved on.' : 'Scene s01 updated.' }) }] }] },
  });
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } });
  cost += 0.0125;
  out({ type: 'result', subtype: 'success', is_error: false, num_turns: 3, duration_ms: 1234, total_cost_usd: cost, result: 'Done.' });
});
