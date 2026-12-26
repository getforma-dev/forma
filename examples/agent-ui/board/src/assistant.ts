// The script of the page: its conversation with the agent of the board.
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';
import { dataCatalog } from '@getforma/a2ui-data';
import { beside } from '../../beside.js';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  // A press on a heading of the table, or on its button for more rows, goes to the agent like every press.
  catalogs: [basicCatalog, dataCatalog],
  place: main.querySelector('[data-forma-place]'),
  // What a model draws for a question stands under the question, and not under the long table.
  placeOf: id => (id === 'answer' ? main.querySelector('#answer')! : undefined),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!),
});
beside(talk, main);
