import { h, mount, createSignal } from '@getforma/core';
const [count, setCount] = createSignal(3);
const [tone, setTone] = createSignal('calm');

mount(() => (
  <main>
    <p>{() => count()}</p>
    <p class={() => tone()}>tone</p>
  </main>
), '#app');
