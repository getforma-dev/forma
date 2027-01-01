// The script of the page. It takes over the screen that the server drew into the first response, and from then on
// sends what a person presses or says to the agent and draws what comes back.
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, showTalk, tellPerson } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  // One sentence for the person when something did not work.
  tell: tellPerson(main.querySelector('#notice')!),
});
// What was said, that the agent works, and the field to talk. What an agent says is text here and never HTML.
showTalk(talk, { said: main.querySelector('#said'), working: main.querySelector('#working'), form: main.querySelector('form') });
inspect(talk); // the panel that shows what the agent sent: only `npm run dev` builds it in
