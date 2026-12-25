import { expect, it } from 'vitest';
import { FILLED, icons } from '../../src/basic/icons.js';
import document from '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };

const names = document.components.Icon.properties.name.oneOf.flatMap(form => ('enum' in form ? form.enum ?? [] : []));

it('there is one icon for each name of the catalog, and no other', () => {
  expect(names).toHaveLength(59);
  expect(Object.keys(icons).sort()).toEqual([...names].sort());
  expect(names).toEqual(expect.arrayContaining([...FILLED]));
});

it('each is a path that begins with a place, and those that look alike are the ones that mean the same', () => {
  for (const [name, path] of Object.entries(icons)) expect(path, name).toMatch(/^M[\d.]+ [\d.]+[-MmLlHhVvAaCcZz\d. ]+$/);
  const alike = Map.groupBy(names, name => icons[name] + String(FILLED.includes(name)));
  expect([...alike.values()].filter(({ length }) => length > 1)).toEqual([['call', 'phone']]);
});
