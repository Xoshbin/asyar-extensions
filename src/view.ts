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

const target = document.getElementById('app')!;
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
