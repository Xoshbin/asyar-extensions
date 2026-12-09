import 'asyar-sdk/tokens.css';
import 'asyar-sdk/preview.css';
import { mount } from 'svelte';
import { ExtensionContext, registerIconElement } from 'asyar-sdk/view';
import type { IRaycastImportService } from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import { setRaycastImportService } from './raycastImportState.svelte';
import DefaultView from './views/DefaultView.svelte';

const context = new ExtensionContext();
context.setExtensionId(manifest.id);
registerIconElement();

setRaycastImportService(context.getService<IRaycastImportService>('raycastImport'));

window.parent.postMessage(
  { type: 'asyar:extension:loaded', extensionId: manifest.id, role: 'view' },
  '*',
);

const target = document.getElementById('app')!;

mount(DefaultView, {
  target,
  props: {
    context,
    extensionId: manifest.id,
  },
});
