// The script of the page: its conversation with the agent of the board.
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, showTalk, tellPerson } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';
import { dataCatalog } from '@getforma/a2ui-data';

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
showTalk(talk, { said: main.querySelector('#said'), working: main.querySelector('#working'), form: main.querySelector('form') });
// The panel that shows what the agent sent, which only a build with `--watch` has in it.
inspect(talk);
