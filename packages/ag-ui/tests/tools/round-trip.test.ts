import { pageToolRoundTrip, scriptedAgent } from './page-tool-agent.js';

// e2e/agent-ui/page-tool.test.mjs holds the same against the Rust server.
pageToolRoundTrip('a scripted agent', scriptedAgent);
