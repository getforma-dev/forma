// src/talk.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';

/** The conversation of the page. A function, so that a test can open a page of its own. */
export function openTalk(main: Element) {
  return conversation({
    url: '/agent',
    catalogs: [basicCatalog],
    place: main.querySelector('[data-forma-place]'),
    hydrate: hydrateWhenReady,
    tell: tellPerson(main.querySelector('#notice')!),
  });
}
