// tests/screen.test.ts
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawSurface, type TestScreen } from '@getforma/a2ui/testing';
import { shelf } from './shelf.js';

let screen: TestScreen | undefined;
afterEach(() => screen?.dispose());

it('the line follows the data, and the agent hears which tool a person typed', async () => {
  screen = await drawSurface(basicCatalog, shelf('Nothing is out.'));
  expect(screen.element('out').textContent).toBe('Nothing is out.');
  await screen.write('/out', 'Out: Saw');
  expect(screen.element('out').textContent).toBe('Out: Saw');
  const field = screen.element('tool').querySelector('input')!;
  field.value = 'Drill';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  screen.element('borrow').click();
  expect(screen.actions()).toMatchObject([{ name: 'borrow', context: { tool: 'Drill' } }]);
});
