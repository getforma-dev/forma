// The script of the page: its conversation with the assistant, which may stop to ask.
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askPerson, conversation, showTalk, tellPerson } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!, { waiting: 'The assistant is still working on what was asked before.' }),
});
// What the agent asks, as a form: a yes before it cancels, and two fields before it pauses. The question is its own, and
// the buttons are the page's: `approve` stands below a question without fields, and `send` below one with fields.
askPerson(talk, main.querySelector('#question')!, {
  messages: { approve: 'Yes, cancel it', send: 'Pause it', decline: 'No, keep it' },
});
showTalk(talk, { said: main.querySelector('#said'), working: main.querySelector('#working'), form: main.querySelector('form') });
// The panel that shows what the agent sent, which only a build with `--watch` has in it.
inspect(talk);
