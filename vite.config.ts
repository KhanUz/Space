import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/client',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    // The entry branches with a top-level await (the wall, or one card
    // for a view tab). The app needs Chrome 157 anyway for content=
    // "drawable"; chrome120 is the oldest target that takes TLA and
    // keeps every other check unchanged.
    target: 'chrome120',
  },
  server: { port: 5173 },
});
