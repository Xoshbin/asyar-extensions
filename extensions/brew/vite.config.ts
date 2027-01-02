import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineExtensionConfig } from 'asyar-sdk/vite';

export default defineExtensionConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  config: {
    plugins: [svelte()],
  },
});
