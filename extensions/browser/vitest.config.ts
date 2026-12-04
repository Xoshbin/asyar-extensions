import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';

export default defineConfig({
  // `svelteTesting()` adds the `browser` resolve condition so the svelte
  // plugin compiles the client (DOM) build for component tests rather than
  // the SSR build (otherwise `mount()` is unavailable on the server).
  plugins: [svelte({ hot: false }), svelteTesting()],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
