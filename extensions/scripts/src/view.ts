import 'asyar-sdk/tokens.css';
import { mount } from 'svelte';
import { ExtensionContext, registerIconElement } from 'asyar-sdk/view';
import manifest from '../manifest.json';
import { initializeScriptServices } from './scriptStore.svelte';
import ScriptLibraryView from './views/ScriptLibraryView.svelte';

const context = new ExtensionContext();
context.setExtensionId(manifest.id);
registerIconElement();

initializeScriptServices(context);

window.parent.postMessage(
  { type: 'asyar:extension:loaded', extensionId: manifest.id, role: 'view' },
  '*',
);

const target = document.getElementById('app')!;
mount(ScriptLibraryView, {
  target,
  props: {
    context,
    extensionId: manifest.id,
  },
});
