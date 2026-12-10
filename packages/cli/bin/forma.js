#!/usr/bin/env node
// The forma launcher. Client configs and install lines name this path
// (bin/forma.js); the CLI itself is dist/cli.js. Line endings stay LF on every
// checkout (.gitattributes): a CRLF shebang line breaks `env` on Unix (FORMA-164).
import { run } from '../dist/cli.js';

process.exitCode = await run(process.argv.slice(2));
