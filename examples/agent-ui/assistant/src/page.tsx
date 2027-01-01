// The page of the assistant, as the server draws it, and nothing else: a place for its screens, what was said, its
// question, and a field to talk. No line of this file is sent to a browser. Its script is `assistant.ts`.
import { h, mount } from '@getforma/core';

function Home() {
  return (
    <main>
      <h1>Subscriptions</h1>
      <div data-forma-place="screens"></div>
      <section class="talk" aria-label="Conversation">
        <p>Cancel or pause one, ask what a year costs, or have the prices checked.</p>
        <ol id="said" role="log" aria-label="What was said"></ol>
        <div id="question" role="group" aria-label="The assistant asks"></div>
        <p id="notice" role="status"></p>
        <p id="working" role="status"></p>
        {/* The button works when the script listens. Until then no browser sends the form by itself. */}
        <form>
          <label for="words">Say it in words</label>
          <input id="words" name="words" autocomplete="off" placeholder="what does a year cost" />
          <button disabled>Send</button>
        </form>
      </section>
    </main>
  );
}

mount(() => Home(), '#app');
