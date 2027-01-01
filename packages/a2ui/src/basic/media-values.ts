// What a person is told of a picture, a film or a sound: whether it is there.
import { createEffect } from '@getforma/core';
import { contextOf } from '../renderer/compiled.js';

/**
 * Keeps `data-state` on the element of a component: `absent` without an address that the page allows, then `loading`,
 * and `ready` or `failed` when the browser knows. A sentence under a player stands there while there is nothing to play,
 * but not for an address that may still be on its way (D32).
 */
export const watched = (props: { readonly url?: string }) => (element: Element): void => {
  const address = (): string | undefined => props.url;
  const media = (element.querySelector('audio, video') ?? element) as HTMLImageElement | HTMLMediaElement;
  const sentence = element.querySelector<HTMLElement>('.a2ui-media-notice > span');
  const isAwaited = sentence === null ? undefined : contextOf(props).awaited('url');
  const say = (state: string): void => {
    element.setAttribute('data-state', state);
    if (sentence !== null) sentence.hidden = state === 'absent' ? isAwaited?.() === true : state !== 'failed';
  };
  for (const [type, state] of [['load', 'ready'], ['loadedmetadata', 'ready'], ['error', 'failed']] as const) {
    media.addEventListener(type, () => { if (address() !== undefined) say(state); });
  }
  createEffect(() => {
    if (address() !== undefined) return say(stateOf(media));
    say('absent');
    // A player goes on with what it has when the address is taken away.
    if ('load' in media) media.load();
  });
};

/** A page that takes over HTML from its server may find that the browser was done before. */
function stateOf(media: HTMLImageElement | HTMLMediaElement): string {
  if ('load' in media) return media.error ? 'failed' : media.readyState > 0 ? 'ready' : 'loading';
  return !media.complete ? 'loading' : media.naturalWidth > 0 ? 'ready' : 'failed';
}
