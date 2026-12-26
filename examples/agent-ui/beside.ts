// What both pages have beside their screens, as the starter has it in its `assistant.ts`: what was said, that the
// assistant works, and the field to talk. And the inspector, which only a build with `--watch` has in it.
import { selectMessages } from '@getforma/ag-ui';
import type { Conversation } from '@getforma/a2ui/conversation';
import { inspect } from '@getforma/a2ui/inspector';

export function beside(talk: Conversation, main: Element): void {
  // Every word is a text node. The same words again change nothing, so a screen reader says them once.
  const said = main.querySelector('#said')!;
  const working = main.querySelector('#working')!;
  const write = (element: Element, words: string) => { if (element.textContent !== words) element.textContent = words; };
  let isOpen = false; // what the page asks for while it opens is for itself, and nobody waits for an answer
  void talk.opened.then(() => { isOpen = true; });
  talk.client.store.subscribe(() => {
    const messages = selectMessages(talk.client.store);
    messages.forEach(({ role, content }, at) => {
      const line = said.children[at] ?? said.appendChild(document.createElement('li'));
      write(line, typeof content === 'string' ? content : '');
      line.className = role;
    });
    while (said.children.length > messages.length) said.lastElementChild?.remove();
    write(working, isOpen && talk.client.store.status() === 'running' ? 'The assistant is working on it.' : '');
  });

  // The words stay in the field until the agent has them.
  const form = main.querySelector('form')!;
  const field = form.querySelector('input')!;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const words = field.value.trim();
    if (words && (await talk.say(words)).kind === 'done' && field.value.trim() === words) field.value = '';
  });
  form.querySelector('button')!.disabled = false;

  inspect({ processor: talk.processor, views: { view: id => talk.surfaces.view(id) }, client: talk.client });
}
