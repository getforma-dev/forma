// npm ranges for the installed-version and agent-setup gates (BB-056, BB-200).
// The rule: a range admits a minor only if it can resolve to a version of
// that minor. No semver dependency (the dependency budget is pinned): the
// range grammar npm documents, read into intervals of (major, minor, patch).
// Minor-range queries drop prerelease and build tags. Exact lock comparisons
// preserve prerelease ordering and eligibility. A
// spec that is not such a range (a tag, a git, file or workspace spec) is
// unknown: null.

/**
 * A version the CLI may use or echo: semver, no shell metacharacters, at most
 * 64 characters. Every version read from the project (installed package.json,
 * Cargo.lock) is checked against it before any use (plan §10 "Untrusted output").
 */
export const STRICT_SEMVER = /^(?=.{5,64}$)\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/**
 * Whether strict semver `a` is older than strict semver `b` by semver's order
 * (build metadata ignored); false when either is not strict semver.
 */
export function olderVersion(a: string, b: string): boolean {
  if (!STRICT_SEMVER.test(a) || !STRICT_SEMVER.test(b)) return false;
  const split = (v: string): [number[], string[]] => {
    const [core, ...pre] = v.split('+')[0].split('-');
    return [core.split('.').map(Number), pre.length ? pre.join('-').split('.') : []];
  };
  const [ac, ap] = split(a);
  const [bc, bp] = split(b);
  for (let i = 0; i < 3; i++) if (ac[i] !== bc[i]) return ac[i] < bc[i];
  // A prerelease is older than its release; two prereleases compare field by field.
  if (ap.length === 0 || bp.length === 0) return ap.length > bp.length;
  for (let i = 0; i < Math.min(ap.length, bp.length); i++) {
    if (ap[i] === bp[i]) continue;
    const [an, bn] = [/^\d+$/.test(ap[i]), /^\d+$/.test(bp[i])];
    if (an && bn) return Number(ap[i]) < Number(bp[i]);
    if (an !== bn) return an;
    return ap[i] < bp[i];
  }
  return ap.length < bp.length;
}

type Triple = readonly [number, number, number];

/** Versions from `lo` (inclusive) to `hi` (exclusive; null is no upper bound). */
interface Interval {
  lo: Triple;
  hi: Triple | null;
}

const ZERO: Triple = [0, 0, 0];
const PART = String.raw`(?:0|[1-9]\d{0,8}|[xX*])`;
/** A version with one to three parts, a wildcard anywhere, an optional `v`, and tags that are dropped. */
const PARTIAL = new RegExp(String.raw`^[v=]*(${PART})(?:\.(${PART}))?(?:\.(${PART}))?(?:[-+][0-9A-Za-z.+-]{0,60})?$`);

/** The parts that are numbers, up to the first wildcard or missing part: `3.1.x` is [3, 1]. */
function parts(text: string): number[] | null {
  const m = PARTIAL.exec(text);
  if (!m) return null;
  const out: number[] = [];
  for (const p of [m[1], m[2], m[3]]) {
    if (p === undefined || /^[xX*]$/.test(p)) break;
    out.push(Number(p));
  }
  return out;
}

const cmp = (a: Triple, b: Triple): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const floor = (p: number[]): Triple => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
/** The first version after every version `p` names: 3.1 gives 3.2.0, 3 gives 4.0.0, 3.1.4 gives 3.1.5, nothing gives null. */
function after(p: number[]): Triple | null {
  if (p.length === 0) return null;
  if (p.length === 1) return [p[0] + 1, 0, 0];
  if (p.length === 2) return [p[0], p[1] + 1, 0];
  return [p[0], p[1], p[2] + 1];
}

function comparator(text: string): Interval | null {
  const m = /^(\^|~>?|>=|<=|>|<|=)?\s*(.*)$/.exec(text);
  if (!m) return null;
  const op = m[1] ?? '';
  const p = parts(m[2] === '' && op === '' ? '*' : m[2]);
  if (p === null) return null;
  const lo = floor(p);
  switch (op) {
    case '':
    case '=':
      return { lo, hi: after(p) };
    case '>=':
      return { lo, hi: null };
    case '>': {
      const next = after(p);
      // `>*` matches nothing.
      return next === null ? { lo: ZERO, hi: ZERO } : { lo: next, hi: null };
    }
    case '<':
      return { lo: ZERO, hi: lo };
    case '<=':
      return { lo: ZERO, hi: after(p) };
    case '~':
    case '~>':
      return { lo, hi: p.length === 0 ? null : p.length === 1 ? [p[0] + 1, 0, 0] : [p[0], p[1] + 1, 0] };
    case '^': {
      if (p.length === 0) return { lo, hi: null };
      // The leftmost non-zero part may not change; with only zeros, the last part given.
      if (p[0] > 0 || p.length === 1) return { lo, hi: [p[0] + 1, 0, 0] };
      if (p[1] > 0 || p.length === 2) return { lo, hi: [0, p[1] + 1, 0] };
      return { lo, hi: [0, 0, p[2] + 1] };
    }
    default:
      return null;
  }
}

function both(a: Interval, b: Interval): Interval {
  const lo = cmp(a.lo, b.lo) >= 0 ? a.lo : b.lo;
  const hi = a.hi === null ? b.hi : b.hi === null ? a.hi : cmp(a.hi, b.hi) <= 0 ? a.hi : b.hi;
  return { lo, hi };
}

/** One `||` alternative: a hyphen range, or comparators that must all hold. */
function alternative(text: string): Interval | null {
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
  if (hyphen) {
    const [from, to] = [parts(hyphen[1]), parts(hyphen[2])];
    if (from === null || to === null) return null;
    return { lo: floor(from), hi: after(to) };
  }
  let out: Interval = { lo: ZERO, hi: null };
  // An operator may stand apart from its version: `>= 3.1.0`.
  const tokens = text.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return out;
  for (const token of tokens) {
    const next = comparator(token);
    if (next === null) return null;
    out = both(out, next);
  }
  return out;
}

const empty = (i: Interval): boolean => i.hi !== null && cmp(i.lo, i.hi) >= 0;

/**
 * npm admits a prerelease only when its alternative explicitly names a
 * prerelease of the same major.minor.patch. Expanded partial/caret/tilde
 * ranges have an exclusive upper bound at the next tuple's first prerelease.
 */
export function rangeAdmitsVersion(spec: string, version: string): boolean | null {
  const text = spec.trim();
  if (text.length > 200) return null;
  const alternatives = text.split('||').map((alt) => alt.trim());
  const intervals = alternatives.map(alternative);
  if (intervals.some((interval) => interval === null)) return null;
  if (!STRICT_SEMVER.test(version)) return false;
  const core = version.split(/[+-]/)[0];
  const prerelease = version.startsWith(`${core}-`);
  // npm simplifies an OR containing its unrestricted range to that range.
  if (prerelease && intervals.some((interval, i) => interval !== null && cmp(interval.lo, ZERO) === 0 && interval.hi === null && !/\d-[0-9A-Za-z]/.test(alternatives[i]!))) return false;
  return alternatives.some((alt) => {
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(alt);
    const tokens = hyphen
      ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`]
      : alt.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
    let acceptsPrerelease = false;
    for (const token of tokens) {
      const [, op, raw] = /^(\^|~>?|>=|<=|>|<|=)?(.*)$/.exec(token)!;
      const bound = raw!.replace(/^[v=]+/, '');
      if (bound.startsWith(`${core}-`)) acceptsPrerelease = true;
      if (STRICT_SEMVER.test(bound)) {
        if (op === '<' && !olderVersion(version, bound)) return false;
        if (op === '<=' && olderVersion(bound, version)) return false;
        if (op === '>' && !olderVersion(bound, version)) return false;
        if (op === '>=' && olderVersion(version, bound)) return false;
        if (!op || op === '=') {
          if (olderVersion(version, bound) || olderVersion(bound, version)) return false;
        }
        if (op !== '^' && op !== '~' && op !== '~>') continue;
      }
      const interval = comparator(token)!;
      const lo = STRICT_SEMVER.test(bound) ? bound : interval.lo.join('.');
      if (olderVersion(version, lo)) return false;
      if (interval.hi !== null && !olderVersion(version, `${interval.hi.join('.')}-0`)) return false;
    }
    return !prerelease || acceptsPrerelease;
  });
}

/**
 * Whether npm takes `version` for a dependency on `spec`; null where that is
 * not known: `spec` is no range, or `version` no strict semver. As
 * rangeAdmitsVersion, but for a range that takes everything (`*`, an empty
 * one, `>=0`): there npm takes a prerelease too.
 */
export function npmAdmits(spec: string, version: string): boolean | null {
  const fits = rangeAdmitsVersion(spec, version);
  if (fits !== false) return fits;
  if (!STRICT_SEMVER.test(version)) return null;
  return spec.split('||').some((alt) => ['0.0.0', '999999999.0.0', '0.0.0-0'].map((v) => rangeAdmitsVersion(alt, v)).join() === 'true,true,false');
}

/** Match a Cargo requirement against the exact release named by a repair command. */
export function cargoRangeAdmitsVersion(spec: string, version: string): boolean | null {
  if (spec.length > 200 || !STRICT_SEMVER.test(version)) return null;
  const core = version.split(/[+-]/, 1)[0]!;
  const prerelease = version.startsWith(`${core}-`);
  const comparators: string[] = [];
  for (const clause of spec.split(',')) {
    // Cargo's bare versions are caret requirements, except wildcards.
    const term = clause.trim().replace(/^(?=\d)(?!\d+(?:\.\d+)*\.[*xX])/, '^');
    const partial = prerelease && /^(\^|~|[<>]=?|=)?\s*(\d+(?:\.\d+)?)(?:\.[*xX])?$/.exec(term);
    if (!partial) {
      comparators.push(term);
      continue;
    }
    // With an omitted patch, Cargo compares only the stated numeric fields.
    // Equal prefixes in an inequality, and wildcard, exact or tilde clauses,
    // do not match a prerelease with a nonempty suffix.
    const [, op, prefix] = partial;
    if (!op || op === '~' || op === '=') return false;
    if ((op === '>=' || op === '<=') && core.startsWith(`${prefix}.`)) return false;
    if (!rangeAdmitsVersion(term, core)) return false;
  }
  // A full comparator must still explicitly admit this prerelease tuple.
  return rangeAdmitsVersion(comparators.join(' '), version);
}

export interface RangeVerdict {
  /** Whether the range can resolve to a version of the minor asked about. */
  admits: boolean;
  /** The one `major.minor` every version of the range has, or null when it spans more than one (or none). */
  only: string | null;
  /** The `major.minor` nearest to what the range resolves to: its highest minor when it has an upper bound, else its lowest. */
  nearest: string;
}

/**
 * What the npm range `spec` says about `minor` (`3.2`): whether it can
 * resolve to a `3.2.x` version, and which minor it is confined to. Null when
 * `spec` is not a semver range this reads (at most 200 characters).
 */
export function rangeAdmitsMinor(spec: string, minor: string): RangeVerdict | null {
  const want = /^(\d{1,9})\.(\d{1,9})$/.exec(minor);
  const text = spec.trim();
  if (!want || text.length > 200) return null;
  const window: Interval = { lo: [Number(want[1]), Number(want[2]), 0], hi: [Number(want[1]), Number(want[2]) + 1, 0] };
  const found: Interval[] = [];
  for (const alt of text.split('||')) {
    const interval = alternative(alt.trim());
    if (interval === null) return null;
    if (!empty(interval)) found.push(interval);
  }
  // Every alternative is empty (`>3 <2`): nothing to say about it.
  if (found.length === 0) return null;
  const admits = found.some((i) => !empty(both(i, window)));
  // The last minor below an exclusive bound: 3.2.0 gives 3.1, 3.1.10 gives 3.1; 3.0.0 has none this can name.
  const top = (i: Interval): string | null => {
    if (i.hi === null) return null;
    if (i.hi[2] > 0) return `${i.hi[0]}.${i.hi[1]}`;
    return i.hi[1] > 0 ? `${i.hi[0]}.${i.hi[1] - 1}` : null;
  };
  const bottom = (i: Interval): string => `${i.lo[0]}.${i.lo[1]}`;
  const highest = found.reduce((a, b) => (cmp(a.lo, b.lo) >= 0 ? a : b));
  const only = found.length === 1 && top(highest) === bottom(highest) ? bottom(highest) : null;
  return { admits, only, nearest: top(highest) ?? bottom(highest) };
}
