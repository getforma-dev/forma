// The page of the board: a place for the figures and the table, what was said, and a field to ask.
import { activateIslands, createSignal, h, mount } from '@getforma/core';
import { selectMessages } from '@getforma/ag-ui';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';
import { dataCatalog } from '@getforma/a2ui-data';
import { inspect } from '@getforma/a2ui/inspector';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  // A press on a heading of the table, or on its button for more rows, goes to the agent like every press.
  catalogs: [basicCatalog, dataCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!),
});
// What was said, beside the board. Every word is a text node.
const said = main.querySelector('#said')!;
talk.client.store.subscribe(() => {
  const messages = selectMessages(talk.client.store);
  messages.forEach(({ role, content }, at) => {
    const line = said.children[at] ?? said.appendChild(document.createElement('li'));
    const words = typeof content === 'string' ? content : '';
    if (line.textContent !== words) line.textContent = words;
    line.className = role;
  });
  while (said.children.length > messages.length) said.lastElementChild?.remove();
});
inspect({ processor: talk.processor, views: talk.surfaces, client: talk.client });

/** The field to ask the agent. An island, as every part of a page that listens. */
function Say() {
  const [isLive, setLive] = createSignal(false);
  return (
    <form
      ref={() => { setLive(true); }}
      onSubmit={async (event: SubmitEvent) => {
        event.preventDefault();
        const field = (event.currentTarget as HTMLFormElement).elements.namedItem('words') as HTMLInputElement;
        const words = field.value.trim();
        // The words stay in the field until the agent has them.
        if (words && (await talk.say(words)).kind === 'done' && field.value.trim() === words) field.value = '';
      }}
    >
      <label for="words">Ask in words</label>
      <input id="words" name="words" autocomplete="off" placeholder="which stations are empty" />
      <button disabled={() => !isLive()}>Send</button>
    </form>
  );
}

function Home() {
  return (
    <main class="wide">
      <h1>Stations</h1>
      <div data-forma-place="board"></div>
      <section class="talk" aria-label="Conversation">
        <p>Press a heading to sort by it, or ask for the busiest, the empty or the full stations.</p>
        <ol id="said" role="log" aria-label="What was said"></ol>
        <p id="notice" role="status"></p>
        <Say />
      </section>
    </main>
  );
}

await activateIslands({ Say });
mount(() => Home(), '#app');
