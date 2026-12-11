// The names of the standard attributes of HTML and SVG (BB-197): the types
// layer gives its jsx.d.ts fix line only for one of them. HTML's attribute
// index with its global attributes (event handlers are written onClick in
// Forma, so they are left out), SVG's presentation attributes and the
// attributes of its common elements, and ARIA's role, aria-* and data-*.
// A name is compared without case and hyphens, so each is found as HTML
// writes it (tabindex, stroke-width) and in its camelCase form (tabIndex,
// strokeWidth).

const HTML = `abbr accept accept-charset accesskey action allow allowfullscreen alpha alt as async
autocapitalize autocomplete autocorrect autofocus autoplay blocking capture charset checked cite class closedby
color colorspace cols colspan command commandfor content contenteditable controls coords crossorigin data
datetime decoding default defer dir dirname disabled download draggable enctype enterkeyhint exportparts
fetchpriority for form formaction formenctype formmethod formnovalidate formtarget headers height hidden
high href hreflang http-equiv id imagesizes imagesrcset inert inputmode integrity is ismap itemid itemprop
itemref itemscope itemtype kind label lang list loading loop low max maxlength media method min minlength
multiple muted name nomodule nonce novalidate open optimum part pattern ping placeholder playsinline
popover popovertarget popovertargetaction poster preload readonly referrerpolicy rel required reversed
role rows rowspan sandbox scope selected shadowrootclonable shadowrootdelegatesfocus shadowrootmode
shadowrootserializable shape size sizes slot span spellcheck src srcdoc srclang srcset start step style
tabindex target title translate type usemap value width wrap writingsuggestions`;

const SVG = `alignment-baseline baseline-shift clip clip-path clip-rule color-interpolation
color-interpolation-filters cursor cx cy d direction display dominant-baseline fill fill-opacity fill-rule
filter flood-color flood-opacity font-family font-size font-size-adjust font-stretch font-style
font-variant font-weight image-rendering letter-spacing lighting-color marker-end marker-mid marker-start
mask mask-type opacity overflow paint-order pointer-events r rx ry shape-rendering stop-color stop-opacity
stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity
stroke-width text-anchor text-decoration text-overflow text-rendering transform transform-box
transform-origin unicode-bidi vector-effect visibility white-space word-spacing writing-mode x y
viewbox preserveaspectratio xmlns points x1 y1 x2 y2 pathlength offset dx dy fx fy fr rotate textlength
lengthadjust gradientunits gradienttransform spreadmethod patternunits patterncontentunits
patterntransform markerunits markerwidth markerheight refx refy orient maskunits maskcontentunits
clippathunits filterunits primitiveunits stddeviation in in2 result operator mode values startoffset`;

const fold = (name: string) => name.toLowerCase().replaceAll('-', '');

const NAMES: ReadonlySet<string> = new Set(`${HTML} ${SVG}`.split(/\s+/).map(fold));
/** HTML's names alone: an SVG-only name (font-size, clip-path) is no attribute of an HTML element. */
const HTML_NAMES: ReadonlySet<string> = new Set(HTML.split(/\s+/).map(fold));

/** SVG's hyphenated names by their folded form: in an <svg> the compiler reads only that spelling (BUILD-610). */
const SVG_HYPHENATED: ReadonlyMap<string, string> = new Map(
  SVG.split(/\s+/)
    .filter((name) => name.includes('-'))
    .map((name) => [fold(name), name]),
);

/** SVG's spelling of a camelCase name of a hyphenated SVG attribute (vectorEffect: vector-effect), or null. */
export function svgSpelling(name: string): string | null {
  return /[A-Z]/.test(name) ? (SVG_HYPHENATED.get(fold(name)) ?? null) : null;
}

/**
 * Whether a JSX property name is a standard attribute, as HTML writes it or in
 * its camelCase form: of HTML or SVG on an SVG element's type (`svg`), of HTML
 * alone on an HTML element's.
 */
export function standardAttribute(name: string, svg = true): boolean {
  return (svg ? NAMES : HTML_NAMES).has(fold(name)) || /^(?:aria|data)(?:-|[A-Z])./.test(name);
}
