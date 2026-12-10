import { h, mount, createSignal } from '@getforma/core';
const [count] = createSignal(3);
const [tone] = createSignal('calm');

mount(() => (
  <main>
    <p>{count()}</p>{/* expect: BUILD-304 */}
    <p class={tone()}>tone</p>{/* expect: BUILD-304 */}
  </main>
), '#app');
