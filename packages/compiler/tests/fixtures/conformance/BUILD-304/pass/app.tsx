import { h, mount, createSignal } from '@getforma/core';
const [count] = createSignal(3);
const [tone] = createSignal('calm');

mount(() => (
  <main>
    <p>{() => count()}</p>
    <p class={() => tone()}>tone</p>
  </main>
), '#app');
