// The page of the board, as the server draws it, and nothing else: a place for the figures and the table, what was
// said, and a field to ask. No line of this file is sent to a browser. Its script is `assistant.ts`.
import { h, mount } from '@getforma/core';

function Home() {
  return (
    <main class="wide">
      <h1>Stations</h1>
      <div data-forma-place="board"></div>
      <section class="talk" aria-label="Conversation">
        <p>Press a heading to sort by it, or ask for the busiest, the empty or the full stations.</p>
        <ol id="said" role="log" aria-label="What was said"></ol>
        <div id="answer"></div>
        <p id="notice" role="status"></p>
        <p id="working" role="status"></p>
        {/* The button works when the script listens. Until then no browser sends the form by itself. */}
        <form>
          <label for="words">Ask in words</label>
          <input id="words" name="words" autocomplete="off" placeholder="which stations are empty" />
          <button disabled>Send</button>
        </form>
      </section>
    </main>
  );
}

mount(() => Home(), '#app');
