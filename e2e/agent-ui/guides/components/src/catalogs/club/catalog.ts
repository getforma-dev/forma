// src/catalogs/club/catalog.ts
import { action, bound, child, choice, defineCatalog, defineComponent, inPage, number, optional, string, when } from '@getforma/a2ui/define';

const Goal = defineComponent({
  description: 'How far a collection is: what came in, of what is needed. One for each thing that is collected for.',
  props: {
    label: [bound(string), 'What is collected for, such as "A new roof".'],
    raised: [bound(number), 'What came in so far.'],
    target: [number, 'What is needed. More than 0.'],
    unit: [optional(choice('euros', 'hours'), 'euros'), 'What is counted: money, or hours of work that members give.'],
    amount: [optional(bound(number)), 'What the person is about to give. Bind it: typing writes it.'],
    give: [optional(action('give', { amount: 'amount' })), 'Raised when a person presses the button.'],
    note: [optional(child), 'One component under the bar, such as a Text that thanks the last giver.'],
  },
  derive: { step: when('unit', { euros: 5, hours: 1 }), filled: inPage(0) },
});

export default defineCatalog({
  catalogId: 'https://example.com/catalogs/club/v1/catalog.json',
  title: 'Club',
  description: 'What the pages of a sports club can draw.',
  components: { Goal },
});
