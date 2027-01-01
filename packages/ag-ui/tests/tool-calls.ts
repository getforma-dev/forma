// A page loads what reads and runs the calls of its tools with the first call of a stream, and the stream waits for that
// file. These tests ask what a page does with a call, so each file starts with it loaded, as a page is after its
// first call. A test that asks about the wait starts from modules of its own: tests/tools/late-file.test.ts.
import { beforeAll } from 'vitest';
import { load } from '../src/families/tools.js';

beforeAll(load);
