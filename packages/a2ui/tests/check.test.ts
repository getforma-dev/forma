import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { check, type Role, type Schema, type SchemaNode } from '../../shared/check.js';
import { A2UI_BASIC_SCHEMA, BASIC_COMPONENT, BASIC_FUNCTIONS, BUTTON_COMPONENT, IMAGE_COMPONENT, MODAL_COMPONENT, SLIDER_COMPONENT, TABS_COMPONENT } from '../src/generated/basic-schema.js';
import { A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, CHILD, CHILD_LIST, COMPONENT_COMMON, DYNAMIC_STRING } from '../src/generated/schema.js';

const message = (value: unknown) => check(A2UI_SCHEMA, AGENT_TO_RENDERER_MESSAGE, value);
const component = (value: unknown) => check(A2UI_BASIC_SCHEMA, BASIC_COMPONENT, value);

describe('what a node can ask for beyond the AG-UI tables', () => {
  const TABLE: Schema = [
    /* 0 */ { m: { left: 1, right: 2 } },
    /* 1 */ { p: { left: 3 }, q: 1, c: 1 },
    /* 2 */ { p: { right: 3 }, q: 1 },
    /* 3 */ { t: 'string' },
    /* 4 */ { m: { left: 1 }, e: 5 },
    /* 5 */ { t: 'object', x: /^[a-z]+$/u },
    /* 6 */ { p: { min: 3, max: 3 }, o: ['min', 'max'], c: 1 },
    /* 7 */ { p: { named: 3 }, a: 8, x: /^[a-z]+$/u },
    /* 8 */ { t: 'number' },
    /* 9 */ { d: 'kind', m: { a: 10 }, e: 11 },
    /* 10 */ { p: { kind: 'a' }, q: 1, c: 1 },
    /* 11 */ { p: { kind: 3, note: 3 }, q: 2, c: 1 },
  ];
  it.each([
    ['the property that is there chooses the member', 0, { left: 1 }, [{ path: '/left', kind: 'type', expected: 'string' }]],
    ['none of them is there', 0, { up: 'x' }, [{ path: '', kind: 'variant', expected: ['left', 'right'] }]],
    ['two of them are there', 0, { left: 'x', right: 'y' }, [{ path: '', kind: 'conflict', expected: ['left', 'right'] }]],
    ['a value that is not an object', 0, 'left', [{ path: '', kind: 'type', expected: 'object' }]],
    ['none of them is there and the rest has a node', 4, { Up: 1, down: 1 }, [{ path: '/Up', kind: 'pattern', expected: '^[a-z]+$' }]],
    ['neither of two names is there', 6, {}, [{ path: '/min', kind: 'missing', expected: ['min', 'max'] }]],
    ['every other property has a node', 7, { named: 'x', other: 'y' }, [{ path: '/other', kind: 'type', expected: 'number' }]],
    ['every other property has a name to match', 7, { named: 'x', Other: 1 }, [{ path: '/Other', kind: 'pattern', expected: '^[a-z]+$' }]],
    ['a tag no member has goes to the rest', 9, { kind: 'b' }, [{ path: '/note', kind: 'missing' }]],
    ['a tag a member has does not', 9, { kind: 'a', note: 'n' }, [{ path: '/note', kind: 'unknown' }]],
  ])('%s', (_name, at, value, issues) => {
    expect(check(TABLE, at, value)).toEqual(issues);
  });

  it.each([[0, { left: 'x' }], [0, { right: 'x', more: 1 }], [4, { up: 1 }], [6, { max: 'x' }], [6, { min: 'x', max: 'x' }], [7, { named: 'x', other: 1 }], [9, { kind: 'b', note: 'n' }]])('node %s accepts %j', (at, value) => {
    expect(check(TABLE, at, value)).toEqual([]);
  });

  it('does not see an inherited property', () => {
    expect(check(TABLE, 0, Object.create({ left: 'x' }))).toEqual([{ path: '', kind: 'variant', expected: ['left', 'right'] }]);
    expect(check(TABLE, 6, Object.create({ min: 'x' }))).toEqual([{ path: '/min', kind: 'missing', expected: ['min', 'max'] }]);
  });

  it('never takes a prototype key for a choice or a described property', () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(check(TABLE, 0, JSON.parse(`{"${key}": {}}`))).toEqual([{ path: '', kind: 'variant', expected: ['left', 'right'] }]);
      expect(check(TABLE, 9, { kind: key, note: 'n' })).toEqual([]);
      expect(component(JSON.parse(`{"id":"a","component":"Divider","${key}":1}`))).toEqual([{ path: `/${key}`, kind: 'unknown' }]);
      expect(component({ id: 'a', component: key }).map(issue => `${issue.kind} ${issue.path}`)).toEqual(['variant /component']);
    }
  });
});

describe('a message', () => {
  it('tells an unknown kind, two kinds and an unknown property apart', () => {
    expect(message({ version: '1.0', futureThing: {} }).map(issue => `${issue.kind} ${issue.path}`)).toEqual(['variant ']);
    expect(message({ version: '1.0', deleteSurface: { surfaceId: 's' }, createSurface: { surfaceId: 's' } })).toEqual([{ path: '', kind: 'conflict', expected: ['createSurface', 'deleteSurface'] }]);
    expect(message({ version: '1.0', deleteSurface: { surfaceId: 's', soon: 1 } })).toEqual([{ path: '/deleteSurface/soon', kind: 'unknown' }]);
  });

  it('leaves a component\'s own settings to the catalog', () => {
    const sent = (component: unknown) => message({ version: '1.0', updateComponents: { surfaceId: 's', components: [component] } });
    expect(sent({ id: 'a', component: 'Anything', whatever: { '@path': 5 } })).toEqual([]);
    expect(sent({ id: 'a-b', component: 'Text' }).map(issue => `${issue.kind} ${issue.path}`)).toEqual(['pattern /updateComponents/components/0/id']);
    expect(sent({ id: 'a', component: 'Surface' }).map(issue => `${issue.kind} ${issue.path}`)).toEqual(['pattern /updateComponents/components/0/component']);
  });

  it('stops at the depth cap in a call that holds itself', () => {
    let offset: unknown = 1;
    for (let index = 0; index < 5000; index++) offset = { '@call': '@index', args: { offset } };
    const issues = message({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'a', component: 'Text', '@accessibility': { label: { '@call': '@index', args: { offset } } } }] } });
    expect(issues.map(issue => issue.kind)).toEqual(['depth']);
  });
});

describe('a component of the Basic Catalog', () => {
  it('is checked with the envelope\'s properties, and a setting it does not have is unknown', () => {
    expect(component({ id: 'a', component: 'Text', text: 'x', '@catalogId': 'c', '@metadata': { extensions: { a: 1 } } })).toEqual([]);
    expect(component({ id: 'a', component: 'Text', text: 'x', colour: 'red' })).toEqual([{ path: '/colour', kind: 'unknown' }]);
    expect(component({ component: 'Text' })).toEqual([{ path: '/id', kind: 'missing' }, { path: '/text', kind: 'missing' }]);
    expect(component({ id: 'a', component: 'Text', text: { '@path': '/a', '@call': 'f' } }).map(issue => `${issue.kind} ${issue.path}`)).toEqual(['conflict /text']);
  });
});

/** Every marked place in a component, found by walking its node with no knowledge of the component. */
function marksOf(schema: Schema, at: number): string[] {
  const found: string[] = [];
  const walk = (node: SchemaNode | undefined, path: string): void => {
    if (node?.r !== undefined) {
      found.push(`${path} ${node.r}${node.w === undefined ? '' : ` ${node.w}`}`);
      return;
    }
    if (node?.i !== undefined) walk(schema[node.i], `${path}[]`);
    for (const [name, child] of Object.entries(node?.p ?? {})) if (typeof child === 'number') walk(schema[child], path === '' ? name : `${path}.${name}`);
  };
  walk(schema[at], '');
  return found.filter(mark => !mark.startsWith('@accessibility')).sort();
}

describe('the marks', () => {
  it.each([
    ['Button', BUTTON_COMPONENT, ['@checks checks', 'action action', 'child child']],
    ['Tabs', TABS_COMPONENT, ['tabs[].child child', 'tabs[].title value']],
    ['Modal', MODAL_COMPONENT, ['content child', 'trigger child']],
    ['Image', IMAGE_COMPONENT, ['description value', 'url value media']],
    ['Slider', SLIDER_COMPONENT, ['@checks checks', 'label value', 'value value']],
  ])('%s', (_name, at, marks) => {
    expect(marksOf(A2UI_BASIC_SCHEMA, at)).toEqual(marks);
  });

  it('mark exactly the settings the catalog document says are dynamic, children, actions or checks', () => {
    const catalog = JSON.parse(readFileSync(resolve(__dirname, '../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8')) as { components: Record<string, unknown> };
    // What a reference in the document stands for. A union with a DataBinding in it may be bound too.
    const roleOf = (schema: Record<string, unknown>): Role | undefined => {
      const name = String(schema.$ref ?? '').replace('common_types.json#/$defs/', '');
      if (name.startsWith('Dynamic')) return 'value';
      const roles: Record<string, Role> = { Child: 'child', ChildList: 'children', Action: 'action' };
      return roles[name] ?? (JSON.stringify(schema.oneOf ?? '').includes('/DataBinding"') || JSON.stringify(schema.allOf ?? '').includes('/Dynamic') ? 'value' : undefined);
    };
    let settings = 0;
    for (const [name, definition] of Object.entries(catalog.components)) {
      const expected: string[] = [];
      const walk = (schema: Record<string, unknown>, path: string): void => {
        const role = path === '' ? undefined : roleOf(schema);
        if (role !== undefined) {
          expected.push(`${path} ${role}${schema['x-a2ui-url-context'] === undefined ? '' : ` ${String(schema['x-a2ui-url-context'])}`}`);
          return;
        }
        if (schema.$ref === 'common_types.json#/$defs/Checkable') expected.push('@checks checks');
        for (const part of (schema.allOf ?? []) as Record<string, unknown>[]) walk(part, path);
        if (schema.items !== undefined) walk(schema.items as Record<string, unknown>, `${path}[]`);
        for (const [key, child] of Object.entries((schema.properties ?? {}) as Record<string, Record<string, unknown>>)) walk(child, path === '' ? key : `${path}.${key}`);
      };
      walk(definition as Record<string, unknown>, '');
      const at = A2UI_BASIC_SCHEMA[BASIC_COMPONENT]?.m?.[name] ?? -1;
      expect(marksOf(A2UI_BASIC_SCHEMA, at), name).toEqual(expected.sort());
      settings += expected.length;
    }
    expect(Object.keys(catalog.components)).toHaveLength(18);
    expect(settings).toBeGreaterThan(35);
  });
});

it('the list of functions says what the catalog document says about each', () => {
  const { functions } = JSON.parse(readFileSync(resolve(__dirname, '../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8')) as {
    functions: Record<string, { returnType: string; requiresUserActivation?: boolean; allowedCallers?: string }>;
  };
  expect(Object.keys(functions)).toHaveLength(14);
  expect(Object.keys(BASIC_FUNCTIONS)).toEqual(Object.keys(functions));
  for (const [name, { returnType, requiresUserActivation = false, allowedCallers }] of Object.entries(functions)) {
    const [at, returns, gesture] = BASIC_FUNCTIONS[name] ?? [];
    expect([returns, gesture === 1], name).toEqual([returnType, requiresUserActivation]);
    expect(allowedCallers, 'the list has no place for it').toBeUndefined();
    // The place is that of this function's own call.
    expect(A2UI_BASIC_SCHEMA[at ?? -1]?.p?.['@call']).toBe(name);
  }
  expect(BASIC_FUNCTIONS.openUrl?.slice(1)).toEqual(['void', 1]);
});

it('describes a catalog a page declares for itself, on top of the same rows', () => {
  const own = A2UI_SCHEMA.length;
  const { id, ...common } = A2UI_SCHEMA[COMPONENT_COMMON]?.p ?? {};
  const schema: Schema = [
    ...A2UI_SCHEMA,
    { d: 'component', m: { Kanban: own + 1 } },
    { p: { id: id ?? -1, component: 'Kanban', title: DYNAMIC_STRING, columns: own + 2, ...common, empty: CHILD }, q: 4, c: 1 },
    { t: 'array', i: own + 3, j: 1 },
    { p: { name: DYNAMIC_STRING, cards: CHILD_LIST }, q: 2, c: 1 },
  ];
  const board = { id: 'root', component: 'Kanban', title: { '@path': '/title' }, columns: [{ name: 'To do', cards: { componentId: 'card', path: '/todo' } }], empty: 'none' };
  expect(check(schema, own, board)).toEqual([]);
  expect(marksOf(schema, own + 1)).toEqual(['columns[].cards children', 'columns[].name value', 'empty child', 'title value']);
  expect(check(schema, own, { ...board, columns: [{ name: 1, cards: ['a b'], wip: 3 }] }).map(issue => `${issue.kind} ${issue.path}`))
    .toEqual(['type /columns/0/name', 'pattern /columns/0/cards/0', 'unknown /columns/0/wip']);
});
