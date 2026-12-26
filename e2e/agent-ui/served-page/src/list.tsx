// The page, as the server draws it, and nothing else. What it does for the surface is one line: the place.
// It has no island. Its script is an entry of its own, assistant.ts, which build.mjs names for this route.
import { h, mount } from '@getforma/core';

function ListPage(props: { thread: string; behind: boolean }) {
  // The place is one empty element. The server puts the surface into it, and the script takes it over there.
  // The button of the form is sent disabled, and works when the script listens. Until then Enter does nothing either.
  // With a button that works, a browser would send the form by itself, and put what a person typed into the address.
  return (
    <main data-thread={props.thread} data-behind={props.behind}>
      <h1>Shopping</h1>
      <div data-forma-place="list"></div>
      <form>
        <label for="words">Or tell the assistant what to buy</label>
        <input id="words" name="words" />
        <button disabled>Send</button>
      </form>
      <div id="question" role="group" aria-label="The assistant asks"></div>
      <p id="notice" role="status"></p>
    </main>
  );
}

// The server uses this call to find the page. None of this file is sent to a browser.
mount(() => ListPage({ thread: '', behind: false }), '#app');
