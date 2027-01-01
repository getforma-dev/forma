// The page, as the server draws it, and nothing else. It listens to nothing itself, so no line of this file is sent to
// a browser: its script is `assistant.ts`, which `build.ts` names for the page.
import { h, mount } from '@getforma/core';

function Home() {
  return (
    <main>
      <h1>Split the bill</h1>
      {/* The agent's screen. The server fills this element, and the script takes it over. */}
      <div data-forma-place="screen"></div>
      <section class="talk" aria-label="Conversation">
        <p>Tell it about the bill: what you paid, the tip, and how many of you there were.</p>
        <ol id="said" role="log" aria-label="What was said"></ol>
        <p id="notice" role="status"></p>
        <p id="working" role="status"></p>
        {/* The button is sent disabled, and works when the script listens. With one that works before, the browser
            would send the form by itself, and put what a person typed into the address. */}
        <form>
          <label for="words">Say it in words</label>
          <input id="words" name="words" autocomplete="off" placeholder="94 for 3 with 20% tip" />
          <button disabled>Send</button>
        </form>
      </section>
    </main>
  );
}

// The server uses this call to find the page.
mount(() => Home(), '#app');
