import { defineExtensionConfig } from 'asyar-sdk/vite';
import { fileURLToPath } from 'node:url';

export default defineExtensionConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  view: false,
});
