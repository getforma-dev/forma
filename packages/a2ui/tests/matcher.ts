// A page loads what reads a pattern with its first pattern, and a rule has no answer until that is there. These tests
// ask what a function gives, so each file starts with it loaded, as a page is a moment after it has drawn. A test that
// asks about the wait starts from modules of its own: tests/functions/late-file.test.ts.
import { beforeAll } from 'vitest';
import { functions } from '../src/basic/functions.js';

beforeAll(() => functions.regex?.load?.());
