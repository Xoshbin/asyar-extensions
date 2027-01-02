import { ExtensionContext, registerIconElement } from 'asyar-sdk/view';
import 'asyar-sdk/src/styles/tokens.css';
import { mount } from 'svelte';
import manifest from '../manifest.json';
import BrewView from './BrewView.svelte';

registerIconElement();

const context = new ExtensionContext();
context.setExtensionId(manifest.id);

export type BrewTab = 'search' | 'installed' | 'outdated';

function resolveInitialTab(): BrewTab {
  const params = new URLSearchParams(window.location.search);
  const raw = (
    params.get('view') ??
    params.get('component') ??
    params.get('command') ??
    ''
  ).toLowerCase();

  if (raw.includes('installed')) return 'installed';
  if (raw.includes('outdated') || raw.includes('upgrade')) return 'outdated';
  return 'search';
}

mount(BrewView, {
  target: document.getElementById('app')!,
  props: {
    context,
    initialTab: resolveInitialTab(),
  },
});
