import { h, mount, createSignal } from '@getforma/core';
const [count, setCount] = createSignal(3);
const [tone, setTone] = createSignal('calm');

mount(() => (
  <main>
    <p>{count()}</p>{/* expect: BUILD-304 */}
    <p class={tone()}>tone</p>{/* expect: BUILD-304 */}
  </main>
), '#app');
