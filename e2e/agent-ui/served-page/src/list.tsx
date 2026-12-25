// The page, as the server draws it. What it does for the surface is one line: the place.
import { h, mount, activateIslands } from '@getforma/core';
// The script of the page runs first: it takes the surface over before anything else of the page starts.
import { say } from './assistant';

/** A person can also tell the agent what to buy. An island, as any part of a page that listens. */
function Say() {
  return (
    <form
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault();
        const field = (event.currentTarget as HTMLFormElement).elements.namedItem('words') as HTMLInputElement;
        void say(field.value);
        field.value = '';
      }}
    >
      <label for="words">Or tell the assistant what to buy</label>
      <input id="words" name="words" />
      <button>Send</button>
    </form>
  );
}

function ListPage(props: { thread: string }) {
  // The place is one empty element, outside every island. The server puts the surface into it, and the script of
  // the page takes it over there.
  return (
    <main data-thread={props.thread}>
      <h1>Shopping</h1>
      <div data-forma-place="list"></div>
      <Say />
      <p id="notice" role="status"></p>
    </main>
  );
}

await activateIslands({ Say });
// The server uses this call to find the page, and takes it out of what a browser loads.
mount(() => ListPage({ thread: '' }), '#app');
