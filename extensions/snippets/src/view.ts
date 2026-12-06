import 'asyar-sdk/tokens.css';
import 'asyar-sdk/preview.css';
import { mount } from 'svelte';
import { ExtensionContext, registerIconElement } from 'asyar-sdk/view';
import manifest from '../manifest.json';
import { initializeSnippetServices, snippetStore } from './snippetStore.svelte';
import { snippetViewState } from './snippetViewState.svelte';
import DefaultView from './views/DefaultView.svelte';
import SnippetFormView from './views/SnippetFormView.svelte';

const context = new ExtensionContext();
context.setExtensionId(manifest.id);
registerIconElement();

initializeSnippetServices(context);

const params = new URLSearchParams(window.location.search);
const viewName = params.get('view') || 'DefaultView';

window.parent.postMessage(
  { type: 'asyar:extension:loaded', extensionId: manifest.id, role: 'view' },
  '*',
);

const target = document.getElementById('app')!;

if (viewName === 'SnippetFormView') {
  snippetViewState.startCreate();
  void snippetStore.init();
  mount(SnippetFormView, {
    target,
    props: {
      context,
      extensionId: manifest.id,
      standalone: true,
    },
  });
} else {
  mount(DefaultView, {
    target,
    props: {
      context,
      extensionId: manifest.id,
    },
  });
}
