// `node --import <this file> <bin> mcp`: the MCP door as a stdio child with the
// network off (tests/nonet.mjs). When the client closes stdin, before the
// server shuts down, it writes one line to stderr:
//   FORMA-NONET {"attempts":[...],"listeners":[...]}

import { blockNetwork, listeners } from './nonet.mjs';

const blocked = blockNetwork();
process.stdin.once('end', () => {
  process.stderr.write(`FORMA-NONET ${JSON.stringify({ attempts: blocked.attempts, listeners: listeners() })}\n`);
});
