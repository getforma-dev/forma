// The page, as the server draws it. What it does for the surface is one line: the place.
import { activateIslands, createSignal, h, mount } from '@getforma/core';
// The script of the page runs first: it takes the surface over before anything else of the page starts.
import { say } from './assistant';

/** A person can also tell the agent what to buy. An island, as any part of a page that listens. */
function Say() {
  // The button is sent disabled, and works when the island does. Until then Enter does nothing either. With a button
  // that works, a browser would send the form by itself, and put what a person typed into the address.
  const [isLive, setLive] = createSignal(false);
  return (
    <form
      ref={() => { setLive(true); }}
      onSubmit={async (event: SubmitEvent) => {
        event.preventDefault();
        const field = (event.currentTarget as HTMLFormElement).elements.namedItem('words') as HTMLInputElement;
        const words = field.value;
        // The words stay until the agent has them, and what was typed meanwhile stays too.
        if (await say(words) && field.value === words) field.value = '';
      }}
    >
      <label for="words">Or tell the assistant what to buy</label>
      <input id="words" name="words" />
      <button disabled={() => !isLive()}>Send</button>
    </form>
  );
}

function ListPage(props: { thread: string; behind: boolean }) {
  // The place is one empty element, outside every island. The server puts the surface into it, and the script of
  // the page takes it over there.
  return (
    <main data-thread={props.thread} data-behind={props.behind}>
      <h1>Shopping</h1>
      <div data-forma-place="list"></div>
      <Say />
      <div id="question" role="group" aria-label="The assistant asks"></div>
      <p id="notice" role="status"></p>
    </main>
  );
}

await activateIslands({ Say });
// The server uses this call to find the page, and takes it out of what a browser loads.
mount(() => ListPage({ thread: '', behind: false }), '#app');
