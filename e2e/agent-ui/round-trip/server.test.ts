import { pageToolRoundTrip } from '../../../packages/ag-ui/tests/tools/page-tool-agent.js';

// page-tool.test.mjs starts the server and this. The headers are those a browser adds by itself.
const origin = process.env.AGENT_ORIGIN;
if (!origin) throw new Error('AGENT_ORIGIN names the server');
pageToolRoundTrip('the Rust server', () => (_url, init) =>
  fetch(`${origin}/agent`, { ...init, mode: 'cors', headers: { ...init?.headers, Origin: origin, Cookie: 'session=demo-ada' } }));
