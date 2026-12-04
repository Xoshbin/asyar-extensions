import 'asyar-sdk/tokens.css';
import { mount } from 'svelte';
import { ExtensionContext, registerIconElement } from 'asyar-sdk/view';
import type {
  IActionService,
  IApplicationService,
  IFeedbackService,
  IStorageService,
  IWindowManagementService,
} from 'asyar-sdk/contracts';
import manifest from '../manifest.json';
import LayoutsView from './views/LayoutsView.svelte';
import SwitchWindowsView from './views/SwitchWindowsView.svelte';

const context = new ExtensionContext();
context.setExtensionId(manifest.id);
registerIconElement();

window.parent.postMessage(
  { type: 'asyar:extension:loaded', extensionId: manifest.id, role: 'view' },
  '*',
);

const storage = context.getService<IStorageService>('storage');
const windowService = context.getService<IWindowManagementService>('window');
const applicationService = context.getService<IApplicationService>('application');
const feedback = context.getService<IFeedbackService>('feedback');
const actions = context.getService<IActionService>('actions');

const viewName = new URLSearchParams(window.location.search).get('view');
const target = document.getElementById('app')!;

if (viewName === 'SwitchWindowsView') {
  mount(SwitchWindowsView, {
    target,
    props: {
      context,
      windowService,
      feedback,
      actions,
    },
  });
} else {
  mount(LayoutsView, {
    target,
    props: {
      context,
      storage,
      windowService,
      applicationService,
      feedback,
      actions,
    },
  });
}
