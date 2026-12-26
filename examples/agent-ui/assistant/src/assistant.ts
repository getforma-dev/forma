// The script of the page: its conversation with the assistant, which may stop to ask.
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askYesOrNo, conversation, tellPerson } from '@getforma/a2ui/conversation';
import { beside } from '../../beside.js';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!, { waiting: 'The assistant is still working on what was asked before.' }),
});
// The agent asks before it cancels. The question is its own, and the two buttons are the page's.
askYesOrNo(talk, main.querySelector('#question')!, { yes: 'Yes, cancel it', no: 'No, keep it' });
beside(talk, main);
