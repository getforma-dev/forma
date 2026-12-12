// DOC-27 (bug bash round 10, H1.2): recipes/form-post is for the minimal
// template and had no pointer for a dashboard app to browser-page section 5,
// as add-page has. DOC-28 (H2.1): a RENDER-601 whose message says 'owner reuse
// key requires' got the catalogue's NavigationConfig fix, and no bundled
// document gave the key's form. Its fix line now gives the rule forma-server
// 3.2.0 checks (1 to 128 bytes of A-Z a-z 0-9 - _ . :), through the same table
// as DOC-23 and DOC-25, and verify's findings look it up with their message.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalogueFor } from '../../src/commands/verify.js';
import { catalogueOf } from '../../src/core/compiler.js';
import { renderVerifyDiagnostic } from '../../src/core/render.js';
import { recipeText } from '../recipe-code.js';

const REUSE = '/: owner reuse key requires 1..128 ASCII identifier bytes';

describe('DOC-27: form-post points a dashboard app to browser-page section 5', () => {
  it('on its template line', () => {
    const line = recipeText('form-post').split('\n').find((l) => l.startsWith('Template:')) ?? '';
    expect(line).toContain('dashboard');
    expect(line).toContain('recipes/browser-page#5-save-data-and-refresh');
  });
});

describe("DOC-28: RENDER-601's owner reuse key", () => {
  const row = { title: 'Native navigation response refused', why: 'why', fix: 'Configure the navigation.' };

  it('the table gives the key rule first: 128 bytes, never the route path', () => {
    const fix = catalogueOf(new Map([['RENDER-601', row]]))('RENDER-601', REUSE)?.fix ?? '';
    expect(fix).toContain('128');
    expect(fix).toContain('route path');
    expect(catalogueOf(new Map([['RENDER-601', row]]))('RENDER-601', '/: missing navigation context')?.fix).toBe(row.fix);
  });

  it("verify's serve finding looks the fix up with its message", () => {
    const raw = { layer: 'serve' as const, code: 'RENDER-601', severity: 'error' as const, file: '', line: 0, column: 0, message: REUSE };
    const fix = renderVerifyDiagnostic(raw, { root: path.resolve('/work/app') }, catalogueFor('3.2.0')).fix;
    expect(fix).toContain('128');
    expect(fix).toContain('route path');
  });

  it('recipes/add-layout gives the key form beside its sentence on reuse keys', () => {
    const line = recipeText('add-layout').split('\n').find((l) => l.includes('reuse key') && l.includes('every route')) ?? '';
    expect(line).toContain('128');
  });
});
