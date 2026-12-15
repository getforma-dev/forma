// BB-230 (stage 1 round 26, E.1). Rust points at a missing name in a
// greeting. A client of verify uses the same editor columns as check.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';

describe('BB-230: the Rust finding points at the name in a UTF-16 editor', () => {
  it.each(['🚆 Welcome', '🎫🎫 Billets', 'Arrivée à São João', 'ようこそ'])('%s', (greeting) => {
    const line = `    format!("${greeting}, {traveller}! 🚆")`;
    const before = line.slice(0, line.indexOf('traveller'));
    // rustc counts Unicode scalar values from one. Its span includes the source.
    const column = Array.from(before).length + 1;
    const row = JSON.stringify({
      reason: 'compiler-message',
      message: {
        level: 'error',
        message: 'cannot find value `traveller` in this scope',
        code: { code: 'E0425' },
        spans: [{
          is_primary: true, file_name: 'src/main.rs', line_start: 4, column_start: column,
          text: [{ text: line, highlight_start: column, highlight_end: column + 9 }],
        }],
      },
    });
    const { findings } = parseCargo(row, '', 101, path.resolve('/station'));
    expect(findings).toMatchObject([{ code: 'VERIFY-002', line: 4, column: before.length + 1 }]);
  });
});
