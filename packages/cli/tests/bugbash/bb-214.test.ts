// BB-214 (bug bash round 11, H2.1): check's TS2322 fix line called a DOM event
// handler that Forma wires (onToggle, onClose, onSelect, onDragStart) no
// attribute of HTML and said to remove it. A lacking name of the form on +
// an event name is a handler: keep it and declare it in jsx.d.ts as a function.

import { describe, expect, it } from 'vitest';
import { typesCatalogue } from '../../src/core/types.js';

const lacking = (name: string, type: string) =>
  `Type '{ ${name}: () => void; }' is not assignable to type '${type}'. Property '${name}' does not exist on type '${type}'.`;

describe('BB-214: an event handler is no unknown attribute', () => {
  it.each([
    ['onToggle', 'HTMLAttributes<HTMLDetailsElement>'],
    ['onClose', 'DialogHTMLAttributes'],
    ['onCancel', 'DialogHTMLAttributes'],
    ['onSelect', 'InputHTMLAttributes'],
    ['onBeforeInput', 'InputHTMLAttributes'],
    ['onDragStart', 'HTMLAttributes<HTMLDivElement>'],
    ['onDrop', 'HTMLAttributes<HTMLDivElement>'],
  ])('%s: keep it, declare it in jsx.d.ts as a function', (name, type) => {
    const fix = typesCatalogue('TS2322', lacking(name, type)).fix;
    expect(fix).toContain('jsx.d.ts');
    expect(fix).toContain(`${name}?: (e: Event) => void`);
    expect(fix).not.toContain('remove');
  });

  it("a wrong case TypeScript corrects (onMousemove, 'Did you mean onMouseMove'): that spelling first", () => {
    const fix = typesCatalogue('TS2322', `${lacking('onMousemove', 'HTMLAttributes<HTMLDivElement>')} Did you mean 'onMouseMove'?`).fix;
    expect(fix).toContain('onMouseMove');
    expect(fix.indexOf('onMouseMove')).toBeLessThan(fix.indexOf('jsx.d.ts'));
  });

  it('control: an on-name that is no event is still to be corrected or removed', () => {
    const fix = typesCatalogue('TS2322', lacking('onFrobnicate', 'HTMLAttributes<HTMLDivElement>')).fix;
    expect(fix).toContain('remove');
    expect(fix).not.toContain('jsx.d.ts');
  });
});
