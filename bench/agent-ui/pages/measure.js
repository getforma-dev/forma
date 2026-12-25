// In every page before its script: the agent that hands over the messages, the clock, and the picture. The same file for
// each contestant. It knows none of them but for the list of what is left out of the picture.
(() => {
  let send;
  let connected;
  const ready = new Promise(resolve => { connected = resolve; });
  /** The end of what this task and its microtasks have asked for. */
  const task = () => new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve();
    port2.postMessage(0);
  });
  const pixel = document.createElement('div');
  pixel.style.cssText = 'position: fixed; right: 0; bottom: 0; width: 1px; height: 1px';
  addEventListener('DOMContentLoaded', () => document.body.append(pixel));
  /** Until a frame with everything that was handed over is drawn: its style, its layout and its paint are done. */
  const frame = async () => {
    // A framework may draw in a task of its own that it asks for in a microtask, as React does. Asked for after that, this
    // one comes later. One task and not two: a frame that comes in between is one more than was measured.
    await null;
    await null;
    await task();
    // One pixel outside of `main` changes in every frame. On a page without a surface Chrome waits 18 ms after a frame that
    // changes nothing. With this line no contestant can meet that wait.
    pixel.style.background = pixel.style.background === 'black' ? 'white' : 'black';
    await new Promise(requestAnimationFrame);
    await task(); // The first task after the frame.
  };
  const timed = async work => {
    const start = performance.now();
    await work();
    return performance.now() - start;
  };

  /** What a contestant shows that is no part of the surface, or in no words. README.md says why. */
  const LEFT_OUT = ['.a2ui-icon', '.a2ui-surface-label', '.a2ui-surface-news'].join();
  const CONTROLS = 'button, input, select, textarea, audio, video';
  /**
   * What a person sees: the words in their order without white space, each control with what it holds, and each image and
   * line. An image is there by its address, since its file may come after the frame. run.mjs asks later whether it did.
   */
  const picture = () => {
    let words = '';
    const controls = [];
    const drawings = [];
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) words += node.data.replace(/\s+/g, '');
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(LEFT_OUT)) return;
      const { display, visibility } = getComputedStyle(node);
      if (display === 'none' || visibility === 'hidden') return;
      if (node.matches(CONTROLS)) {
        const isChoice = node.matches('[type=checkbox], [type=radio], [aria-pressed]');
        controls.push(isChoice ? String(node.checked ?? node.ariaPressed === 'true')
          : node.matches('button') ? (node.disabled ? 'disabled' : 'button')
          : node.matches('audio, video') ? node.localName : `=${node.value}`);
        if (node.matches('textarea, audio, video')) return; // What is in them is for a browser that has none.
      }
      if (node.matches('img')) drawings.push(`image ${node.src}`);
      if (node.matches('hr, [role=separator]')) drawings.push('line');
      for (const child of (node.shadowRoot ?? node).childNodes) walk(child);
    };
    walk(document.querySelector('main'));
    return { words, controls: controls.sort(), drawings: drawings.sort() };
  };

  /** Counts what changes under `main`, also inside a shadow root. Never on while time is taken. */
  const changes = () => {
    const options = { subtree: true, childList: true, characterData: true, attributes: true };
    let count = 0;
    const observer = new MutationObserver(records => { count += records.length; });
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      observer.observe(root, options);
      return root;
    };
    const roots = node => { for (const element of node.querySelectorAll('*')) if (element.shadowRoot) { observer.observe(element.shadowRoot, options); roots(element.shadowRoot); } };
    roots(document);
    observer.observe(document.querySelector('main'), options);
    return () => {
      const all = count + observer.takeRecords().length;
      count = 0;
      return all;
    };
  };

  globalThis.agent = { connect(to) { send = to; connected(performance.now()); } };
  globalThis.measure = {
    /** From the last byte of the page's scripts and styles until it can take a message. */
    async start() {
      const now = await ready;
      const files = performance.getEntriesByType('resource').filter(({ initiatorType, name }) => initiatorType !== 'fetch' && /\.(?:js|css)$/.test(name) && !name.endsWith('/measure.js'));
      const before = files.filter(({ responseEnd }) => responseEnd <= now);
      return now - Math.max(...before.map(({ responseEnd }) => responseEnd));
    },
    frame,
    picture,
    /** From handing over the first message to the frame that has it. */
    first: ({ opening }) => timed(async () => { send([opening]); await frame(); }),
    /** Each update to its frame, one after the other. */
    async updates({ updates }) {
      const times = [];
      for (const { message } of updates) times.push(await timed(async () => { send([message]); await frame(); }));
      return times;
    },
    /** The surface as it was after the first message, in a new drawing. Without it the updates would end where they began. */
    async reset({ opening }) {
      send([{ version: opening.version, deleteSurface: { surfaceId: opening.createSurface.surfaceId } }]);
      await frame();
      send([opening]);
      await frame();
    },
    /** Each update in a task of its own, as events come out of a stream, and the frame after the last. */
    stream: ({ updates }) => timed(async () => {
      for (const { message } of updates) {
        send([message]);
        await task();
      }
      await frame();
    }),
    /** All updates in one call, and the frame after it. */
    burst: ({ updates }) => timed(async () => { send(updates.map(({ message }) => message)); await frame(); }),
    /** `times` times all updates, for the memory. A frame now and then, as on a page that is seen. */
    async again({ updates }, times) {
      for (let round = 0; round < times; round++) for (const [index, { message }] of updates.entries()) {
        send([message]);
        await (index % 10 ? task() : frame());
      }
      await frame();
    },
    /** The trace without a clock: the picture after each message, those that were not there in their frame, and what each message changed. */
    async check({ opening, updates }) {
      const pictures = [];
      const late = [];
      const records = [];
      const settled = async () => { for (let count = 0; count < 3; count++) await frame(); await new Promise(resolve => setTimeout(resolve, 5)); };
      const count = changes();
      for (const [step, message] of [opening, ...updates.map(update => update.message)].entries()) {
        send([message]);
        await frame();
        const now = JSON.stringify(picture());
        const changed = count();
        await settled();
        const then = picture();
        if (JSON.stringify(then) !== now) late.push(step);
        records.push(changed + count());
        pictures.push(then);
      }
      return { pictures, late, records };
    },
    /** How long a frame takes in which the surface does not change: what each step holds besides the update. */
    async empty() {
      const times = [];
      for (let count = 0; count < 50; count++) times.push(await timed(frame));
      return times;
    },
  };
})();
