import { pageToolRoundTrip, scriptedAgent } from './page-tool-agent.js';

// FORMA-468 adds a second line here, with a fetch that reaches the Rust producer.
pageToolRoundTrip('a scripted agent', scriptedAgent);
