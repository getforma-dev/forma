// tests/shelf.ts
import { servedPlace } from '@getforma/a2ui/testing';

const borrow = { event: { name: 'borrow', context: { tool: { '@path': '/tool' } } } };

/** The shelf as the agent of the shed sends it: what is out, a field for a tool, and a button. */
export const shelf = (out: string) => ({
  components: [
    { id: 'root', component: 'Column', children: ['out', 'tool', 'borrow'] },
    { id: 'out', component: 'Text', text: { '@path': '/out' } },
    { id: 'tool', component: 'TextField', label: 'Which tool?', value: { '@path': '/tool' } },
    { id: 'borrow', component: 'Button', child: 'borrow_label', action: borrow },
    { id: 'borrow_label', component: 'Text', text: 'Borrow it' },
  ],
  dataModel: { out, tool: '' },
});

/** The page as the server sends it before anything is drawn: the place with its thread and its label. */
export const PAGE = `<main>
  ${servedPlace('shelf', { label: 'Shed' })}
  <p id="notice" role="status"></p>
</main>`;
