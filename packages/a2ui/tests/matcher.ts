// A page loads what reads a pattern with its first pattern, and what writes a date with its first date, and a call has
// no answer until its file is there. These tests ask what a function gives, so each file starts with both loaded, as a
// page is a moment after it has drawn. A test that asks about the wait starts from modules of its own:
// tests/functions/late-file.test.ts and late-date.test.ts.
import { beforeAll } from 'vitest';
import { functions } from '../src/basic/functions.js';

beforeAll(() => Promise.all([functions.regex?.load?.(), functions.formatDate?.load?.()]));
