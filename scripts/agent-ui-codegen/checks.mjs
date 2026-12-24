/**
 * The model as one table of check nodes, the data the hand-written checkers read
 * (`packages/shared/check.ts`, and `check.rs` in each crate).
 *
 * A node here is neutral: `{ type, nonNull, values, minimum, maximum, pattern,
 * items, minItems, properties: [[name, node]], required, closed, tag, variants }`.
 * `properties` lists the required names first and `required` counts them. A
 * property that must equal one string holds that string in place of a node.
 * `variants` is `[[constant, node]]` beside a `tag` and `[node]` without one.
 * Equal nodes are stored once, and the nodes used most come first so their
 * numbers are short.
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "the table holds each shape once and only what the roots reach"
 */

const CHILD_LISTS = ['properties', 'variants'];

function children(node) {
  const found = [];
  if (node.items !== undefined) found.push(node.items);
  for (const list of CHILD_LISTS) for (const entry of node[list] ?? []) found.push(Array.isArray(entry) ? entry[1] : entry);
  return found.filter(child => typeof child === 'number');
}

function withChildren(node, map) {
  const copy = { ...node };
  const at = child => (typeof child === 'number' ? map(child) : child);
  if (copy.items !== undefined) copy.items = map(copy.items);
  for (const list of CHILD_LISTS) {
    if (copy[list] !== undefined) copy[list] = copy[list].map(entry => (Array.isArray(entry) ? [entry[0], at(entry[1])] : at(entry)));
  }
  return copy;
}

/**
 * Build the table for the definitions named in `roots` and everything they reach.
 * Returns `{ nodes, definitions }`, where `definitions` maps each definition in the table to its node.
 */
export function buildChecks(model, roots) {
  const nodes = [];
  const slots = new Map();

  function ofDefinition(name) {
    if (!slots.has(name)) {
      // The slot is taken before the definition is read, so a definition that contains itself finds it.
      const slot = nodes.push(null) - 1;
      slots.set(name, slot);
      nodes[slot] = build(model.type(name));
    }
    return slots.get(name);
  }

  const add = node => nodes.push(node) - 1;
  const of = type => (type.kind === 'ref' ? ofDefinition(type.name) : add(build(type)));
  const ofProperty = type => {
    const { kind, values } = model.resolve(type);
    return kind === 'values' && values.length === 1 && typeof values[0] === 'string' ? values[0] : of(type);
  };

  function build(type) {
    switch (type.kind) {
      case 'ref': return { alias: ofDefinition(type.name) };
      case 'any': return type.nonNull ? { nonNull: true } : {};
      case 'values': return { values: type.values };
      case 'string': return type.pattern === undefined ? { type: 'string' } : { type: 'string', pattern: type.pattern };
      case 'boolean': return { type: 'boolean' };
      case 'integer':
      case 'number': {
        const node = { type: type.kind };
        if (type.minimum !== undefined) node.minimum = type.minimum;
        if (type.maximum !== undefined) node.maximum = type.maximum;
        return node;
      }
      case 'array': {
        const node = { type: 'array' };
        const items = model.resolve(type.items);
        if (items.kind !== 'any' || items.nonNull) node.items = of(type.items);
        if (type.minItems !== undefined) node.minItems = type.minItems;
        return node;
      }
      case 'object': {
        const all = model.properties(type);
        const ordered = [...all.filter(property => property.required), ...all.filter(property => !property.required)];
        const node = { type: 'object' };
        if (ordered.length > 0) node.properties = ordered.map(property => [property.name, ofProperty(property.type)]);
        const required = all.filter(property => property.required).length;
        if (required > 0) node.required = required;
        if (type.closed) node.closed = true;
        return node;
      }
      case 'union':
        return type.tag === undefined
          ? { variants: type.variants.map(variant => of(variant.type)) }
          : { tag: type.tag, variants: type.variants.map(variant => [variant.tag, of(variant.type)]) };
      default:
        throw new Error(`no check for a type of kind ${type.kind}`);
    }
  }

  for (const root of roots) {
    if (model.type(root) === undefined) throw new Error(`the root ${root} is not a definition`);
    ofDefinition(root);
  }

  // A definition that is only another name for a node points at that node.
  const direct = index => {
    for (let hops = 0; nodes[index].alias !== undefined; index = nodes[index].alias) {
      if (hops++ > nodes.length) throw new Error('a definition is only a reference to itself');
    }
    return index;
  };

  // Merge equal nodes until none are left: leaves first, then whatever holds them.
  let same = nodes.map((_, index) => direct(index));
  for (;;) {
    const first = new Map();
    const next = same.map(index => {
      const key = JSON.stringify(withChildren(nodes[index], child => same[child]));
      if (!first.has(key)) first.set(key, index);
      return first.get(key);
    });
    if (next.every((index, at) => index === same[at])) break;
    same = next.map(index => next[index]);
  }

  // Keep what the roots reach, most used first.
  const uses = new Map();
  const order = [];
  const visit = index => {
    const node = same[index];
    uses.set(node, (uses.get(node) ?? 0) + 1);
    if (uses.get(node) > 1) return;
    order.push(node);
    children(nodes[node]).forEach(visit);
  };
  for (const root of roots) visit(slots.get(root));
  const sorted = [...order].sort((a, b) => uses.get(b) - uses.get(a) || order.indexOf(a) - order.indexOf(b));
  const number = new Map(sorted.map((node, at) => [node, at]));
  // The checkers choose a member of a union by JSON type from the member's own type.
  for (const node of sorted) {
    if (nodes[node].tag !== undefined) continue;
    for (const member of nodes[node].variants ?? []) {
      if (nodes[same[member]].type === undefined) throw new Error('a union by JSON type has a member that is itself a union or a list of values, which the checkers cannot choose yet');
    }
  }
  return {
    nodes: sorted.map(node => withChildren(nodes[node], child => number.get(same[child]))),
    definitions: new Map([...slots].filter(([, slot]) => number.has(same[slot])).map(([name, slot]) => [name, number.get(same[slot])])),
  };
}
