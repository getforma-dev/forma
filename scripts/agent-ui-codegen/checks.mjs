/**
 * The model as one table of check nodes, the data the hand-written checkers read
 * (`packages/shared/check.ts`, and `check.rs` in each crate).
 *
 * A node here is neutral: `{ type, nonNull, values, minimum, maximum, pattern,
 * items, minItems, properties: [[name, node]], required, some, closed, rest,
 * tag, variants, otherwise, role, urlContext }`.
 * `properties` lists the required names first and `required` counts them. A
 * property that must equal one string holds that string in place of a node.
 * `variants` is `[[constant, node]]` beside a `tag`, `[[key, node]]` when the
 * property that is there chooses, and `[node]` when the JSON type does.
 * Equal nodes are stored once, and the nodes used most come first so their
 * numbers are short.
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "the table holds each shape once and only what the roots reach"
 */

const CHILDREN = ['items', 'rest', 'otherwise'];
const CHILD_LISTS = ['properties', 'variants'];

function children(node) {
  const found = [];
  for (const key of CHILDREN) if (node[key] !== undefined) found.push(node[key]);
  for (const list of CHILD_LISTS) for (const entry of node[list] ?? []) found.push(Array.isArray(entry) ? entry[1] : entry);
  return found.filter(child => typeof child === 'number');
}

function withChildren(node, map) {
  const copy = { ...node };
  const at = child => (typeof child === 'number' ? map(child) : child);
  for (const key of CHILDREN) if (copy[key] !== undefined) copy[key] = map(copy[key]);
  for (const list of CHILD_LISTS) {
    if (copy[list] !== undefined) copy[list] = copy[list].map(entry => (Array.isArray(entry) ? [entry[0], at(entry[1])] : at(entry)));
  }
  return copy;
}

/**
 * Build the table for the definitions named in `roots` and everything they reach.
 * Returns `{ nodes, definitions, base, named }`, where `definitions` maps each definition in the table to its node.
 *
 * With `extend`, the roots of another table, the result starts with exactly that
 * table's nodes, so a file can add its own to them. `base` counts those, and `named` holds
 * the definitions that table already names.
 *
 * `marks` puts a role on nodes, for a reader that walks a component's settings:
 * `{ roles: { [definition]: role }, bound: definition, role }`, where a union
 * with the `bound` definition as a member gets the second.
 */
export function buildChecks(model, roots, { extend = [], marks } = {}) {
  const nodes = [];
  const slots = new Map();

  function ofDefinition(name) {
    if (!slots.has(name)) {
      // The slot is taken before the definition is read, so a definition that contains itself finds it.
      const slot = nodes.push(null) - 1;
      slots.set(name, slot);
      const role = marks?.roles[name];
      // A definition with a role keeps a node of its own, even when it is another name for one without.
      nodes[slot] = role === undefined ? build(model.type(name)) : { ...build(model.resolve(model.type(name))), role };
    }
    return slots.get(name);
  }

  const add = node => nodes.push(node) - 1;
  const of = type => {
    if (type.kind !== 'ref') return add(build(type));
    if (type.urlContext === undefined || marks === undefined) return ofDefinition(type.name);
    return add({ ...build(model.resolve(type)), urlContext: type.urlContext });
  };
  // The checkers choose a member of a union by JSON type from the member's own type, so it is said even where it shows.
  const typed = type => {
    const node = of(type);
    const { kind } = model.resolve(type);
    if (kind !== 'union' && kind !== 'values') return node;
    if (!model.composed) throw new Error('a union by JSON type has a member that is itself a union or a list of values, which this source does not use');
    const { role: _, ...rest } = type.kind === 'ref' ? build(model.resolve(type)) : nodes[node];
    return add({ type: model.jsonType(type), ...rest });
  };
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
        if (type.without !== undefined) throw new Error(`no check for an object without ${type.without.join(' and ')}, outside a union by key`);
        const node = { type: 'object' };
        if (ordered.length > 0) node.properties = ordered.map(property => [property.name, ofProperty(property.type)]);
        const required = all.filter(property => property.required).length;
        if (required > 0) node.required = required;
        if (type.some !== undefined) node.some = type.some;
        if (type.closed) node.closed = true;
        if (type.names !== undefined) node.pattern = type.names;
        if (type.rest !== undefined) node.rest = of(type.rest);
        return node;
      }
      case 'union': {
        const bound = marks !== undefined && [type, ...type.variants.map(variant => model.resolve(variant.type))]
          .some(({ kind, variants }) => kind === 'union' && variants.some(variant => variant.type.kind === 'ref' && variant.type.name === marks.bound));
        const node = bound ? { role: marks.role } : {};
        if (type.by === 'type') return { variants: type.variants.map(variant => typed(variant.type)), ...node };
        if (type.by === 'tag') node.tag = type.tag;
        node.variants = type.variants.flatMap(variant => {
          const at = of(variant.type);
          return (variant.tags ?? [variant.key]).map(chosen => [chosen, at]);
        });
        if (type.otherwise !== undefined) node.otherwise = of(type.otherwise);
        return node;
      }
      default:
        throw new Error(`no check for a type of kind ${type.kind}`);
    }
  }

  const take = root => {
    if (model.type(root) === undefined) throw new Error(`the root ${root} is not a definition`);
    ofDefinition(root);
  };
  extend.forEach(take);
  const named = new Set(slots.keys());
  roots.forEach(take);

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
  const reached = (from, without) => {
    const uses = new Map();
    const order = [];
    const visit = index => {
      const node = same[index];
      if (without.includes(node)) return;
      uses.set(node, (uses.get(node) ?? 0) + 1);
      if (uses.get(node) > 1) return;
      order.push(node);
      children(nodes[node]).forEach(visit);
    };
    for (const root of from) visit(slots.get(root));
    return order.map((node, at) => ({ node, at })).sort((a, b) => uses.get(b.node) - uses.get(a.node) || a.at - b.at).map(({ node }) => node);
  };
  const base = reached(extend, []);
  const sorted = [...base, ...reached(roots, base)];
  const number = new Map(sorted.map((node, at) => [node, at]));
  return {
    base: base.length,
    named,
    nodes: sorted.map(node => withChildren(nodes[node], child => number.get(same[child]))),
    definitions: new Map([...slots].filter(([, slot]) => number.has(same[slot])).map(([name, slot]) => [name, number.get(same[slot])])),
  };
}
