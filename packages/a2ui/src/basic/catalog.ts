/**
 * The Basic Catalog as a declaration: upstream's document as it is, and what drawing its components needs beside it.
 * `scripts/agent-ui-codegen/basic.mjs` reads this in Node. A page loads what that writes, and never this file.
 */
import document from '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };
import { fromDocument, inPage, keyIn, missing, when } from '../define.ts';

/** When a rule that failed is held against the person: `typed-values.ts`. What the checks say of an empty field stands there from the start. */
const judged = { wrong: inPage(false), problem: inPage(''), advice: inPage(''), quiet: inPage(missing('value')) };

export default fromDocument(document, {
  ChoicePicker: {
    keys: { options: 'value' }, state: { filter: '', stage: 0 },
    derive: {
      ...judged,
      // The data may name several options where one can be chosen. `spare` is each after the first: nothing is, until the page runs.
      group: inPage(''), picked: inPage(''), 'options.named': keyIn('value'), 'options.spare': inPage(false),
      'options.chosen': when('options.named', { true: when('options.spare', { true: false, false: true }), false: false }),
      'options.hidden': inPage(false),
      type: when('variant', { multipleSelection: 'checkbox', mutuallyExclusive: 'radio' }),
      role: when('variant', { multipleSelection: 'group', mutuallyExclusive: 'radiogroup' }),
    },
  },
  DateTimeInput: {
    state: { stage: 0, form: '' },
    derive: {
      type: when('enableDate', {
        true: when('enableTime', { true: 'datetime-local', false: 'date' }),
        false: when('enableTime', { true: 'time', false: 'date' }),
      }),
      shown: inPage(''), earliest: inPage(''), latest: inPage(''),
      ...judged,
    },
  },
  CheckBox: { state: { stage: 0 }, derive: judged },
  // HTML takes no heading and no list in a `button`.
  Button: { phrasing: true },
  Icon: { derive: { path: inPage('') } },
  // An image without the attribute is read out by its address.
  Image: { derive: { alt: inPage('') } },
  Modal: { state: { open: false, title: '' } },
  Slider: { state: { stage: 0 }, derive: { ...judged, step: inPage('any'), empty: inPage(false), said: inPage('') } },
  Tabs: {
    keys: { tabs: '@index' }, state: { open: '0' },
    derive: {
      'tabs.selected': keyIn('open'),
      'tabs.state': when('tabs.selected', { true: 'true', false: 'false' }),
      'tabs.tabindex': when('tabs.selected', { true: 0, false: -1 }),
      'tabs.tab': inPage(''), 'tabs.panel': inPage(''),
    },
  },
  TextField: {
    state: { stage: 0 },
    derive: {
      multiline: when('variant', { shortText: false, longText: true, number: false, obscured: false }),
      secret: when('variant', { shortText: false, longText: false, number: false, obscured: true }),
      keyboard: when('variant', { shortText: 'text', longText: 'text', number: 'decimal', obscured: 'text' }),
      ...judged,
    },
  },
});
