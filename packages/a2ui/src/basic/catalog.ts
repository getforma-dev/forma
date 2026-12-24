/**
 * The Basic Catalog as a declaration: upstream's document as it is, and what drawing its components needs beside it.
 * `scripts/agent-ui-codegen/basic.mjs` reads this in Node. A page loads what that writes, and never this file.
 */
import document from '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };
import { fromDocument, inPage, keyIn, when } from '../define.ts';

export default fromDocument(document, {
  ChoicePicker: {
    keys: { options: 'value' }, state: { filter: '' },
    derive: {
      type: when('variant', { multipleSelection: 'checkbox', mutuallyExclusive: 'radio' }),
      'options.chosen': keyIn('value'), 'options.hidden': inPage(false),
    },
  },
  DateTimeInput: {
    derive: {
      type: when('enableDate', {
        true: when('enableTime', { true: 'datetime-local', false: 'date' }),
        false: when('enableTime', { true: 'time', false: 'date' }),
      }),
      shown: inPage(''), earliest: inPage(''), latest: inPage(''),
    },
  },
  Icon: { derive: { path: inPage('') } },
  Modal: { state: { open: false } },
  Slider: { derive: { step: inPage('any') } },
  Tabs: {
    keys: { tabs: '@index' }, state: { open: '0' },
    derive: {
      'tabs.selected': keyIn('open'),
      'tabs.state': when('tabs.selected', { true: 'true', false: 'false' }),
      'tabs.tabindex': when('tabs.selected', { true: 0, false: -1 }),
    },
  },
  TextField: {
    derive: {
      type: when('variant', { shortText: 'text', longText: 'text', number: 'text', obscured: 'password' }),
      multiline: when('variant', { shortText: false, longText: true, number: false, obscured: false }),
    },
  },
}, {
  // The views that are still to be written, each with its ticket.
  pending: {
    Text: 'FORMA-488', Row: 'FORMA-488', Column: 'FORMA-488', List: 'FORMA-488', Card: 'FORMA-488', Button: 'FORMA-488',
    Image: 'FORMA-489', Icon: 'FORMA-489', Divider: 'FORMA-489', Video: 'FORMA-489', AudioPlayer: 'FORMA-489',
    Tabs: 'FORMA-490', Modal: 'FORMA-490',
    CheckBox: 'FORMA-491', ChoicePicker: 'FORMA-491', Slider: 'FORMA-491',
    TextField: 'FORMA-492', DateTimeInput: 'FORMA-492',
  },
});
