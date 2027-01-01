// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // A view is TSX, and `h` of @getforma/core makes its elements. The tests draw, so they need a document.
  esbuild: { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' },
  test: { environment: 'happy-dom' },
});
