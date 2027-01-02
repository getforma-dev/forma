// What a server leaves out by decision, in one place: each with its reason, and the section that decides it. The page
// writes it when it has taken over. Any other difference between the server and the page is a fault of one of them.
import { isFields, type Fields } from '../../../tests/conformance/suites.js';
import type { Write } from '../../pages/parity.js';
import { clean } from '../../pages/plain.js';

export interface Rule {
  readonly name: string;
  readonly why: string;
  readonly section: string;
  /** Whether it explains what the page wrote in this component. `all` is what it wrote in the whole surface. */
  explains(write: Write, component: Fields | undefined, all: readonly Write[]): boolean;
}

/** What a server's HTML has where a value is missing: no attribute, an empty one, or no text. */
const isNothing = (value: string | null): boolean => value === null || value === '';
const isAscii = (value: string | null): boolean => /^[\0-\x7f]*$/.test(value ?? '');
/** Whether an address has a path that every browser reads as it stands (`address.rs`). */
const isPlain = (address: string): boolean => /^[\w\-./~!$&'()*+,;=:@%]*(?:[?#][!-[\]-~]*)?$/.test(address) && !/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(address.replace(/[?#].*/, ''));
/** The calls that wait for the page: every function but those that `COMPUTED` of the crate names. In a template they stand as `${name(`. */
const LATE = /"@call":"(?:formatNumber|formatCurrency|formatDate|pluralize)"|\$\{(?:[^}]*[^\w])?(?:formatNumber|formatCurrency|formatDate|pluralize)\(/;
const isLate = (value: unknown): boolean => LATE.test(JSON.stringify(value ?? null));
const labelOf = (component: Fields | undefined): boolean => isFields(component?.['@accessibility']);

/** The attributes and texts that a view makes of an `inPage` value, by the component: `tag.class@name`. What the server wrote is the `first` of its `server.json`. */
const IN_PAGE: Readonly<Record<string, RegExp>> = {
  Image: /^img\.a2ui-image@alt$/,
  Icon: /^path\.@d$/,
  Tabs: /^button\.a2ui-tab@(?:id|aria-controls)$|^div\.a2ui-tab-panel@(?:id|aria-labelledby)$/,
  CheckBox: /^input\.@aria-invalid$|^p\.a2ui-(?:error|hint)@#text$/,
  TextField: /^(?:input|textarea)\.@aria-invalid$|^p\.a2ui-(?:error|hint)@#text$/,
  ChoicePicker: /^fieldset\.a2ui-choice@(?:id|aria-invalid)$|^input\.@aria-labelledby$|^p\.a2ui-(?:error|hint)@#text$/,
  Slider: /^input\.@(?:step|aria-valuetext|aria-invalid)$|^div\.a2ui-slider@data-empty$|^p\.a2ui-(?:error|hint)@#text$/,
  DateTimeInput: /^input\.@(?:value|min|max|aria-invalid)$|^p\.a2ui-(?:error|hint)@#text$/,
  Entry: /^output\.@#text$/,
  Question: /^p\.needs@#text$/,
  Amount: /^button\.@button$/,
  Level: /^input\.@step$/,
  Sheet: /^li\.@hidden$/,
  // Of `@getforma/a2ui-data`: a number or a day in the person's language, and the catalog's own words with their language.
  Figure: /^span\.a2ui-(?:said|amount)@#text$|^p\.a2ui-figure-change@(?:#text|lang|dir|data-direction)$|^div\.a2ui-figure@data-(?:tone|unit)$/,
  Table: /^span\.a2ui-(?:said|table-hint)@(?:#text|lang)$|^p\.a2ui-table-count@(?:#text|lang)$|^button\.a2ui-table-more@(?:#text|lang|hidden)$/,
};
/** What the first value of an `inPage` value looks like where it is not nothing. */
const FIRST = new Set(['any', '0', 'none', 'plain']);

/** What a `ref` of a view writes: whether the browser has the picture, the film or the sound, and the package's own words, whose places are hidden or closed at first. */
const BY_REF: Readonly<Record<string, RegExp>> = {
  Image: /^img\.a2ui-image@data-state$/,
  Video: /^div\.a2ui-video@data-state$|^span\.@(?:hidden|lang|#text)$/,
  AudioPlayer: /^div\.a2ui-audio-player@data-state$|^span\.@(?:hidden|lang|#text)$/,
  Modal: /^div\.a2ui-modal-trigger@(?:role|tabindex)$/,
  ChoicePicker: /^input\.@aria-label$/,
  // The box of a table takes the focus while it scrolls, which only a browser knows.
  Table: /^div\.a2ui-table-box@(?:tabindex|role|aria-labelledby)$/,
};
const spot = ({ tag, class: name, name: what }: Write): string => `${tag}.${name}@${what}`;
const typeOf = (component: Fields | undefined): string => String(component?.component ?? '');

/** What the page puts there is empty too, so nobody sees it. */
export const EMPTY_TEXT: Rule = {
  name: 'the place of an empty text', section: 'SSR.md 2; D50',
  why: 'HTML cannot say that an empty text stands there, and what would hold its place takes room. The page puts the text there.',
  explains: ({ kind, name, to }) => kind === 'made' && name === '#text' && to === '',
};

/** The one thing that the HTML may have otherwise than the page describes it while it takes over. */
export const IN_ANOTHER_SCRIPT: Rule = {
  name: 'a label in another script than ASCII', section: 'SSR.md 2, "@accessibility"; D46',
  why: 'Whether it is the name of the frame takes the tables of Unicode, which the crate does not have.',
  explains: ({ component: id, name, from }, component, all) => labelOf(component) && isNothing(from) && /^(?:aria-label|alt|role)$/.test(name)
    && all.some(write => write.component === id && write.name === 'aria-label' && write.from === null && !isAscii(write.to)),
};

export const RULES: readonly Rule[] = [
  {
    name: 'a late value', section: 'SSR.md 3',
    why: 'It asks for the language data of the browser, or it is a function of the application. The server leaves its place empty.',
    explains: ({ kind, from }, component) => (kind === 'attribute' || kind === 'text' || kind === 'made') && isNothing(from) && isLate(component),
  },
  {
    name: 'the sentence of an empty field whose value is late', section: 'D87; SSR.md 3',
    why: 'A late value counts as nothing until the page has it. Then the field holds something, and what is wrong is said as of a value, in another line.',
    explains: (write, component) => write.kind === 'text' && write.to === '' && /^p\.(?:a2ui-hint|needs)@#text$/.test(spot(write)) && isLate(component?.[typeOf(component) === 'Question' ? 'answer' : 'value']),
  },
  {
    name: 'a check rule that waits for the page', section: 'SSR.md 3',
    why: 'A rule that reaches a late function is passed over, so the server shows the sentence of a rule after it, or the one that the data brings for that rule.',
    explains({ kind, from }, component) {
      const rules = component?.['@checks'];
      return kind === 'text' && Array.isArray(rules) && LATE.test(JSON.stringify(rules)) && rules.some(rule => isFields(rule) && (rule.message === undefined || clean(rule.message) === from || (isFields(rule.condition) && '@path' in rule.condition)));
    },
  },
  {
    name: 'a value that only the page works out', section: 'DEFINITION.md 8 and 9',
    why: 'Its rule is JavaScript. The server writes the first value that the catalog declares.',
    explains: (write, component) => (isNothing(write.from) || FIRST.has(write.from ?? '')) && IN_PAGE[typeOf(component)]?.test(spot(write)) === true,
  },
  {
    name: 'what only a page knows, and the words of the package', section: 'SSR.md 2, "Left out"',
    why: 'Whether the browser has a picture, or whether something in a place can be pressed, is known when it is there. A sentence of the package stands in a place that is hidden at first.',
    explains: (write, component) => BY_REF[typeOf(component)]?.test(spot(write)) === true,
  },
  {
    name: 'an address that browsers read in more than one way', section: 'SSR.md 2, "Where media may come from"',
    why: 'A server has no browser to ask where such an address leads, so it writes only one that says it.',
    explains: ({ kind, tag, name, from, to }) => kind === 'attribute' && /^(?:(?:img|video|audio)@(?:src|poster)|input@value)$/.test(`${tag}@${name}`) && from === null && !isPlain(to ?? ''),
  },
  {
    name: 'a second option where one can be chosen', section: 'DEFINITION.md 9, ChoicePicker',
    why: 'Which of the options that the data names is the first takes JavaScript. The server marks each, and the page keeps the first.',
    explains: ({ tag, name, from, to }, component) => typeOf(component) === 'ChoicePicker' && component?.variant !== 'multipleSelection' && `${tag}@${name}` === 'input@checked' && from === '' && to === null,
  },
  IN_ANOTHER_SCRIPT,
  {
    name: 'the label of a picture as its `alt`', section: 'SSR.md 2, "@accessibility"',
    why: 'The view writes that attribute itself, and a server never writes over a view.',
    explains: ({ tag, name }, component) => labelOf(component) && tag === 'img' && name === 'alt',
  },
  {
    name: 'words that are joined, and an attribute that is taken away', section: 'SSR.md 2, "@accessibility"',
    why: 'A server only adds attributes. The page joins the words on a control and its error to the description, and takes away what would hide a name.',
    explains: ({ kind, name, to }, component) => kind === 'attribute' && labelOf(component) && (name === 'aria-description' ? to !== null : /^aria-(?:describedby|labelledby|hidden)$/.test(name) && to === null),
  },
  EMPTY_TEXT,
  {
    name: 'a weight that a browser writes another way', section: 'SSR.md 2, "weight"',
    why: 'Only a number of at most six decimals and without an exponent has one text in every browser.',
    explains: ({ name, from, to }, component) => name === 'style' && from === null && /^flex-grow: [\d.e+-]+;$/.test(to ?? '') && !/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(String(component?.weight)),
  },
  {
    name: 'a component without a view', section: 'SSR.md 2, "browserOnly"',
    why: 'The catalog says that only a browser can draw it. An empty box keeps its place.',
    explains: ({ kind }, component) => (kind === 'made' || kind === 'removed') && typeOf(component) === 'Trend',
  },
  {
    name: 'line ends and the character 0', section: 'parity-rules.md, rule 1',
    why: 'HTML has no way to write them, so a parser gives what stands for them.',
    explains: ({ kind, from, to }) => (kind === 'attribute' || kind === 'text') && from !== to && from === clean(to),
  },
];

/** What the third comparison lets differ in what a reader is told. No component of the Basic Catalog has it: its view writes a text, a space and an element side by side. */
export const SPACE_BESIDE_A_MARK: Pick<Rule, 'name' | 'why' | 'section'> = {
  name: 'a space beside a marker', section: 'parity-rules.md, "The marker vocabulary"',
  why: 'The markers of a server stay in the page. Chrome leaves a space that stands after a comment out of what it tells a reader, in any page.',
};

/** The rule that explains a write, if there is one. */
export const ruleFor = (write: Write, component: Fields | undefined, all: readonly Write[], rules = RULES): Rule | undefined => rules.find(rule => rule.explains(write, component, all));
