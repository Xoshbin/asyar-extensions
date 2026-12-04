<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type IApplicationService,
    type IFeedbackService,
    type IStorageService,
    type IWindowManagementService,
    type WindowBounds,
  } from 'asyar-sdk/contracts';
  import type { ExtensionContext } from 'asyar-sdk/view';
  import manifest from '../../manifest.json';
  import {
    boundsToPct,
    createSlotsFromTemplate,
    findMonitorIndexForBounds,
    PRESET_TEMPLATES,
  } from '../lib/geometry';
  import { loadLayouts, saveLayouts } from '../lib/storage';
  import { SLOT_COLORS, type WindowLayout, type WindowSlot } from '../lib/types';

  interface Props {
    context: ExtensionContext;
    storage: IStorageService;
    windowService: IWindowManagementService;
    applicationService: IApplicationService;
    feedback: IFeedbackService;
    actions: IActionService;
  }

  let { context, storage, windowService, applicationService, feedback, actions }: Props = $props();

  let layouts = $state<WindowLayout[]>([]);
  let selectedLayoutIndex = $state(0);
  let monitors = $state<WindowBounds[]>([{ x: 0, y: 0, width: 1920, height: 1080 }]);
  let appOptions = $state<Array<{ name: string; bundleId?: string | null }>>([]);
  let loading = $state(true);

  let editingLayout = $state<WindowLayout | null>(null);
  let selectedSlotId = $state<string | null>(null);
  let activeMonitorIndex = $state(0);
  let statusBanner = $state<string | null>(null);
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  function showStatus(msg: string) {
    statusBanner = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusBanner = null;
    }, 2500);
  }

  let selectedLayout = $derived(layouts[selectedLayoutIndex] ?? null);

  type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
  const RESIZE_EDGES: ReadonlyArray<{ edge: ResizeEdge; className: string }> = [
    { edge: 'n', className: 'resize-edge resize-n' },
    { edge: 's', className: 'resize-edge resize-s' },
    { edge: 'e', className: 'resize-edge resize-e' },
    { edge: 'w', className: 'resize-edge resize-w' },
    { edge: 'nw', className: 'resize-corner resize-nw' },
    { edge: 'ne', className: 'resize-corner resize-ne' },
    { edge: 'sw', className: 'resize-corner resize-sw' },
    { edge: 'se', className: 'resize-corner resize-se' },
  ];

  let canvasEl = $state<HTMLDivElement | null>(null);
  let dragState = $state<{
    slotId: string;
    mode: 'move' | 'resize';
    edge?: ResizeEdge;
    startX: number;
    startY: number;
    origXPct: number;
    origYPct: number;
    origWidthPct: number;
    origHeightPct: number;
  } | null>(null);

  let appSearchQuery = $state('');
  let appDropdownOpen = $state(false);
  let appHighlightIndex = $state(0);
  let presetsDropdownOpen = $state(false);

  let filteredAppOptions = $derived.by(() => {
    const q = appSearchQuery.trim().toLowerCase();
    if (!q) return appOptions;
    return appOptions.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        (a.bundleId && a.bundleId.toLowerCase().includes(q)),
    );
  });

  $effect(() => {
    // Reset app picker search whenever the selected slot changes
    selectedSlotId;
    appSearchQuery = '';
    appDropdownOpen = false;
    appHighlightIndex = 0;
  });

  let selectedSlot = $derived(
    editingLayout?.slots.find((s) => s.id === selectedSlotId) ?? null,
  );

  let visibleSlots = $derived(
    editingLayout?.slots.filter((s) => s.monitorIndex === activeMonitorIndex) ?? [],
  );

  onMount(async () => {
    const [saved, mons, apps, openWins] = await Promise.all([
      loadLayouts(storage),
      windowService.getMonitors().catch(() => [{ x: 0, y: 0, width: 1920, height: 1080 }]),
      applicationService.listApplications().catch(() => []),
      windowService.listWindows().catch(() => []),
    ]);

    layouts = saved;
    if (mons.length > 0) monitors = mons;

    const seen = new Set<string>();
    const combined: Array<{ name: string; bundleId?: string | null }> = [];
    for (const w of openWins) {
      const key = (w.appBundleId || w.appName).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push({ name: w.appName, bundleId: w.appBundleId });
      }
    }
    for (const a of apps as Array<{ name?: string; bundleId?: string }>) {
      if (!a.name) continue;
      const key = (a.bundleId || a.name).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        combined.push({ name: a.name, bundleId: a.bundleId ?? null });
      }
    }
    combined.sort((a, b) => a.name.localeCompare(b.name));
    appOptions = combined;
    loading = false;
  });

  function startNewLayout() {
    const slots = createSlotsFromTemplate(PRESET_TEMPLATES[0], 0);
    editingLayout = {
      id: `layout-${Date.now()}`,
      name: `Workspace ${layouts.length + 1}`,
      slots,
      updatedAt: Date.now(),
    };
    activeMonitorIndex = 0;
    selectedSlotId = slots[0]?.id ?? null;
  }

  function editLayout(layout: WindowLayout) {
    editingLayout = JSON.parse(JSON.stringify(layout));
    activeMonitorIndex = editingLayout?.slots[0]?.monitorIndex ?? 0;
    selectedSlotId = editingLayout?.slots[0]?.id ?? null;
  }

  async function captureCurrentScreen(intoExisting = false) {
    try {
      const openWindows = await windowService.listWindows();
      const visible = openWindows.filter((w) => !w.isMinimized);
      if (visible.length === 0) {
        showStatus('No open windows to capture');
        return;
      }

      const capturedSlots: WindowSlot[] = [];
      for (let i = 0; i < visible.length; i++) {
        const w = visible[i];
        try {
          const bounds = await windowService.getWindowBounds(w.id);
          const monIdx = findMonitorIndexForBounds(bounds, monitors);
          const mon = monitors[monIdx] ?? monitors[0];
          const pct = boundsToPct(bounds, mon);
          capturedSlots.push({
            id: `slot-${Date.now()}-${i}`,
            appName: w.appName,
            appBundleId: w.appBundleId ?? null,
            monitorIndex: monIdx,
            ...pct,
            color: SLOT_COLORS[i % SLOT_COLORS.length],
          });
        } catch {
          // Skip windows that refuse AX/bounds queries
        }
      }

      if (capturedSlots.length === 0) {
        showStatus('Could not read window positions');
        return;
      }

      if (intoExisting && editingLayout) {
        editingLayout.slots = capturedSlots;
        activeMonitorIndex = capturedSlots[0].monitorIndex;
        selectedSlotId = capturedSlots[0].id;
      } else {
        editingLayout = {
          id: `layout-${Date.now()}`,
          name: `Captured Layout ${layouts.length + 1}`,
          slots: capturedSlots,
          updatedAt: Date.now(),
        };
        activeMonitorIndex = capturedSlots[0].monitorIndex;
        selectedSlotId = capturedSlots[0].id;
      }
      showStatus(`Captured ${capturedSlots.length} window(s)`);
    } catch {
      showStatus('Failed to capture open windows');
    }
  }

  async function persistAndSync(next: WindowLayout[]) {
    layouts = next;
    await saveLayouts(storage, next);
    await context.request('layouts-updated').catch(() => {});
  }

  async function saveEditingLayout() {
    if (!editingLayout) return;
    const trimmed = editingLayout.name.trim() || 'Untitled Layout';
    const updated: WindowLayout = {
      ...editingLayout,
      name: trimmed,
      updatedAt: Date.now(),
    };
    const exists = layouts.some((l) => l.id === updated.id);
    const next = exists
      ? layouts.map((l) => (l.id === updated.id ? updated : l))
      : [...layouts, updated];

    await persistAndSync(next);
    editingLayout = null;
    selectedSlotId = null;
    showStatus(`Saved "${trimmed}"`);
  }

  async function deleteLayout(id: string) {
    const next = layouts.filter((l) => l.id !== id);
    await persistAndSync(next);
    if (selectedLayoutIndex >= next.length) {
      selectedLayoutIndex = Math.max(0, next.length - 1);
    }
    showStatus('Layout deleted');
  }

  async function duplicateLayout(layout: WindowLayout) {
    const copy: WindowLayout = {
      ...JSON.parse(JSON.stringify(layout)),
      id: `layout-${Date.now()}`,
      name: `${layout.name} Copy`,
      updatedAt: Date.now(),
    };
    const next = [...layouts, copy];
    await persistAndSync(next);
    selectedLayoutIndex = next.length - 1;
    showStatus(`Duplicated "${layout.name}"`);
  }

  const ACTION_IDS = [
    'window-layouts:apply',
    'window-layouts:edit',
    'window-layouts:duplicate',
    'window-layouts:delete',
    'window-layouts:capture',
    'window-layouts:new',
    'window-layouts:save',
    'window-layouts:add-slot',
    'window-layouts:remove-slot',
    'window-layouts:back',
  ];

  function clearRegisteredActions() {
    for (const id of ACTION_IDS) {
      actions.unregisterAction(id);
    }
  }

  $effect(() => {
    clearRegisteredActions();
    const isEditing = Boolean(editingLayout);
    const current = selectedLayout;
    const slot = selectedSlot;

    if (isEditing) {
      actions.registerAction({
        id: 'window-layouts:save',
        title: 'Save Layout',
        icon: 'icon:check',
        shortcut: 'Mod+Enter',
        primary: true,
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => saveEditingLayout(),
      });
      actions.registerAction({
        id: 'window-layouts:capture',
        title: 'Capture Current Screen',
        icon: 'icon:camera',
        shortcut: 'Mod+G',
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => captureCurrentScreen(true),
      });
      actions.registerAction({
        id: 'window-layouts:add-slot',
        title: 'Add Window Slot',
        icon: 'icon:plus',
        shortcut: 'Mod+N',
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => addSlot(),
      });
      if (slot) {
        actions.registerAction({
          id: 'window-layouts:remove-slot',
          title: `Remove ${slot.appName || 'Selected'} Slot`,
          icon: 'icon:trash',
          shortcut: 'Control+X',
          confirm: true,
          destructive: true,
          extensionId: manifest.id,
          context: ActionContext.EXTENSION_VIEW,
          execute: () => removeSlot(slot.id),
        });
      }
      actions.registerAction({
        id: 'window-layouts:back',
        title: 'Back to Layouts List',
        icon: 'icon:arrow-left',
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => {
          editingLayout = null;
          selectedSlotId = null;
        },
      });
    } else {
      if (current) {
        actions.registerAction({
          id: 'window-layouts:apply',
          title: `Apply "${current.name}"`,
          icon: 'icon:play',
          shortcut: 'Enter',
          primary: true,
          extensionId: manifest.id,
          context: ActionContext.EXTENSION_VIEW,
          execute: () => applyLayout(current.id),
        });
        actions.registerAction({
          id: 'window-layouts:edit',
          title: `Edit "${current.name}"`,
          icon: 'icon:pencil',
          shortcut: 'Mod+E',
          extensionId: manifest.id,
          context: ActionContext.EXTENSION_VIEW,
          execute: () => editLayout(current),
        });
        actions.registerAction({
          id: 'window-layouts:duplicate',
          title: `Duplicate "${current.name}"`,
          icon: 'icon:copy',
          shortcut: 'Mod+D',
          extensionId: manifest.id,
          context: ActionContext.EXTENSION_VIEW,
          execute: () => duplicateLayout(current),
        });
        actions.registerAction({
          id: 'window-layouts:delete',
          title: `Delete "${current.name}"`,
          icon: 'icon:trash',
          shortcut: 'Control+X',
          confirm: true,
          destructive: true,
          extensionId: manifest.id,
          context: ActionContext.EXTENSION_VIEW,
          execute: () => deleteLayout(current.id),
        });
      }
      actions.registerAction({
        id: 'window-layouts:capture',
        title: 'Capture Current Screen',
        icon: 'icon:camera',
        shortcut: 'Mod+G',
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => captureCurrentScreen(false),
      });
      actions.registerAction({
        id: 'window-layouts:new',
        title: 'New Layout',
        icon: 'icon:plus',
        shortcut: 'Mod+N',
        extensionId: manifest.id,
        context: ActionContext.EXTENSION_VIEW,
        execute: () => startNewLayout(),
      });
    }

    return () => {
      clearRegisteredActions();
    };
  });

  onDestroy(() => {
    clearRegisteredActions();
  });

  function onWindowKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target?.isContentEditable) {
      return;
    }

    if (editingLayout) {
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (selectedSlotId) {
          e.preventDefault();
          removeSlot(selectedSlotId);
        }
      }
      return;
    }

    if (layouts.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedLayoutIndex = (selectedLayoutIndex + 1) % layouts.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedLayoutIndex = (selectedLayoutIndex - 1 + layouts.length) % layouts.length;
    }
  }

  async function applyLayout(id: string) {
    await context.request('apply-layout', { layoutId: id });
  }

  function applyTemplate(tplIdx: number) {
    if (!editingLayout) return;
    const otherMonitorSlots = editingLayout.slots.filter(
      (s) => s.monitorIndex !== activeMonitorIndex,
    );
    const fresh = createSlotsFromTemplate(PRESET_TEMPLATES[tplIdx], activeMonitorIndex);
    editingLayout.slots = [...otherMonitorSlots, ...fresh];
    selectedSlotId = fresh[0]?.id ?? null;
  }

  function addSlot() {
    if (!editingLayout) return;
    const idx = editingLayout.slots.length;
    const slot: WindowSlot = {
      id: `slot-${Date.now()}-${idx}`,
      appName: '',
      appBundleId: null,
      monitorIndex: activeMonitorIndex,
      xPct: 10,
      yPct: 10,
      widthPct: 40,
      heightPct: 80,
      color: SLOT_COLORS[idx % SLOT_COLORS.length],
    };
    editingLayout.slots = [...editingLayout.slots, slot];
    selectedSlotId = slot.id;
  }

  function removeSlot(id: string) {
    if (!editingLayout) return;
    editingLayout.slots = editingLayout.slots.filter((s) => s.id !== id);
    if (selectedSlotId === id) {
      selectedSlotId = editingLayout.slots[0]?.id ?? null;
    }
  }

  function onSlotPointerDown(
    e: PointerEvent,
    slot: WindowSlot,
    mode: 'move' | 'resize',
    edge?: ResizeEdge,
  ) {
    e.stopPropagation();
    selectedSlotId = slot.id;
    dragState = {
      slotId: slot.id,
      mode,
      edge,
      startX: e.clientX,
      startY: e.clientY,
      origXPct: slot.xPct,
      origYPct: slot.yPct,
      origWidthPct: slot.widthPct,
      origHeightPct: slot.heightPct,
    };
  }

  function onWindowPointerMove(e: PointerEvent) {
    if (!dragState || !canvasEl || !editingLayout) return;
    const rect = canvasEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const snap = e.shiftKey ? 1 : 5;
    const dxPct = Math.round((((e.clientX - dragState.startX) / rect.width) * 100) / snap) * snap;
    const dyPct = Math.round((((e.clientY - dragState.startY) / rect.height) * 100) / snap) * snap;

    const slot = editingLayout.slots.find((s) => s.id === dragState!.slotId);
    if (!slot) return;

    if (dragState.mode === 'move') {
      slot.xPct = Math.min(Math.max(0, dragState.origXPct + dxPct), 100 - slot.widthPct);
      slot.yPct = Math.min(Math.max(0, dragState.origYPct + dyPct), 100 - slot.heightPct);
      return;
    }

    const edge = dragState.edge ?? 'se';
    const minSize = 10;

    if (edge.includes('e')) {
      slot.widthPct = Math.min(
        Math.max(minSize, dragState.origWidthPct + dxPct),
        100 - dragState.origXPct,
      );
    }
    if (edge.includes('s')) {
      slot.heightPct = Math.min(
        Math.max(minSize, dragState.origHeightPct + dyPct),
        100 - dragState.origYPct,
      );
    }
    if (edge.includes('w')) {
      const rightEdge = dragState.origXPct + dragState.origWidthPct;
      const nextX = Math.min(Math.max(0, dragState.origXPct + dxPct), rightEdge - minSize);
      slot.xPct = nextX;
      slot.widthPct = rightEdge - nextX;
    }
    if (edge.includes('n')) {
      const bottomEdge = dragState.origYPct + dragState.origHeightPct;
      const nextY = Math.min(Math.max(0, dragState.origYPct + dyPct), bottomEdge - minSize);
      slot.yPct = nextY;
      slot.heightPct = bottomEdge - nextY;
    }
  }

  function onWindowPointerUp() {
    dragState = null;
  }

  function selectAppForSlot(slot: WindowSlot, app: { name: string; bundleId?: string | null } | null) {
    if (!app) {
      slot.appName = '';
      slot.appBundleId = null;
    } else {
      slot.appName = app.name;
      slot.appBundleId = app.bundleId ?? null;
    }
    appSearchQuery = '';
    appDropdownOpen = false;
    appHighlightIndex = 0;
  }

  function onAppSearchKeydown(e: KeyboardEvent, slot: WindowSlot) {
    const items = filteredAppOptions;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      appDropdownOpen = true;
      if (items.length > 0) {
        appHighlightIndex = (appHighlightIndex + 1) % items.length;
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      appDropdownOpen = true;
      if (items.length > 0) {
        appHighlightIndex = (appHighlightIndex - 1 + items.length) % items.length;
      }
    } else if (e.key === 'Enter' && appDropdownOpen) {
      e.preventDefault();
      const chosen = items[appHighlightIndex];
      if (chosen) {
        selectAppForSlot(slot, chosen);
      }
    } else if (e.key === 'Escape') {
      appDropdownOpen = false;
      appSearchQuery = '';
    }
  }
</script>

<svelte:window
  onpointermove={onWindowPointerMove}
  onpointerup={onWindowPointerUp}
  onkeydown={onWindowKeydown}
/>

<div class="container">
  {#if statusBanner}
    <div class="status-pill">{statusBanner}</div>
  {/if}
  {#if loading}
    <div class="empty">Loading window layouts…</div>
  {:else if editingLayout}
    <header class="toolbar">
      <button class="btn secondary" onclick={() => (editingLayout = null)}>← Back</button>
      <input
        class="name-input"
        type="text"
        bind:value={editingLayout.name}
        placeholder="Layout name (e.g. Coding Mode)"
      />
      <button class="btn secondary" onclick={() => captureCurrentScreen(true)}>
        Capture Screen
      </button>
      <button class="btn primary" onclick={saveEditingLayout}>Save Layout</button>
    </header>

    <div class="editor-bar">
      <div class="monitor-tabs">
        {#each monitors as mon, idx}
          <button
            class="chip"
            class:active={activeMonitorIndex === idx}
            onclick={() => (activeMonitorIndex = idx)}
          >
            Display {idx + 1} ({Math.round(mon.width)}×{Math.round(mon.height)})
          </button>
        {/each}
      </div>
      <div class="editor-actions-bar">
        <div
          class="presets-dropdown-wrap"
          onfocusout={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              presetsDropdownOpen = false;
            }
          }}
        >
          <button
            type="button"
            class="chip presets-trigger"
            aria-haspopup="menu"
            aria-expanded={presetsDropdownOpen}
            onclick={() => (presetsDropdownOpen = !presetsDropdownOpen)}
            onkeydown={(e) => {
              if (e.key === 'Escape') presetsDropdownOpen = false;
            }}
          >
            Presets ▾
          </button>
          {#if presetsDropdownOpen}
            <div class="presets-menu" role="menu" aria-label="Layout Presets">
              {#each PRESET_TEMPLATES as tpl, idx}
                <button
                  type="button"
                  role="menuitem"
                  class="presets-menu-item"
                  title="Apply {tpl.label} preset (replaces slots on this display)"
                  onclick={() => {
                    applyTemplate(idx);
                    presetsDropdownOpen = false;
                  }}
                >
                  {tpl.label}
                </button>
              {/each}
            </div>
          {/if}
        </div>
        <button class="chip add-slot-btn" onclick={addSlot}>+ Add Slot</button>
      </div>
    </div>

    <div class="editor-body">
      <div class="canvas-wrap">
        <div class="canvas" bind:this={canvasEl}>
          {#each visibleSlots as slot (slot.id)}
            <div
              class="slot-box"
              class:selected={selectedSlotId === slot.id}
              style:left="{slot.xPct}%"
              style:top="{slot.yPct}%"
              style:width="{slot.widthPct}%"
              style:height="{slot.heightPct}%"
              style:border-color={slot.color}
              style:background-color="{slot.color}26"
              onpointerdown={(e) => onSlotPointerDown(e, slot, 'move')}
              role="button"
              tabindex="0"
              onclick={() => (selectedSlotId = slot.id)}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') selectedSlotId = slot.id;
              }}
            >
              <span class="slot-label">{slot.appName || 'Any / Unassigned'}</span>
              <span class="slot-dims">{slot.widthPct}% × {slot.heightPct}%</span>
              {#each RESIZE_EDGES as item (item.edge)}
                <div
                  class={item.className}
                  onpointerdown={(e) => onSlotPointerDown(e, slot, 'resize', item.edge)}
                  role="presentation"
                ></div>
              {/each}
              <div class="resize-corner-indicator" aria-hidden="true"></div>
            </div>
          {/each}
        </div>
        <p class="hint">
          Drag boxes to move, drag any edge or corner to resize (Hold Shift for 1% precision). Press Backspace to remove selected slot.
        </p>
      </div>

      <aside class="inspector">
        {#if selectedSlot}
          <div class="field app-picker">
            <label for="slot-app-search">Application</label>
            <div class="app-search-wrap">
              <input
                id="slot-app-search"
                type="text"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck={false}
                placeholder={selectedSlot.appName || 'Search apps…'}
                value={appDropdownOpen ? appSearchQuery : selectedSlot.appName}
                onfocus={() => {
                  appDropdownOpen = true;
                  appSearchQuery = '';
                  appHighlightIndex = 0;
                }}
                oninput={(e) => {
                  appSearchQuery = e.currentTarget.value;
                  appDropdownOpen = true;
                  appHighlightIndex = 0;
                }}
                onblur={() => {
                  appDropdownOpen = false;
                  appSearchQuery = '';
                }}
                onkeydown={(e) => onAppSearchKeydown(e, selectedSlot!)}
              />
              {#if selectedSlot.appName}
                <button
                  type="button"
                  class="app-clear-btn"
                  title="Clear assigned app"
                  onmousedown={(e) => {
                    e.preventDefault();
                    selectAppForSlot(selectedSlot!, null);
                  }}
                >
                  ×
                </button>
              {/if}
            </div>
            {#if appDropdownOpen}
              <div class="app-dropdown" role="listbox" aria-label="Applications">
                <button
                  type="button"
                  class="app-option muted"
                  onmousedown={(e) => {
                    e.preventDefault();
                    selectAppForSlot(selectedSlot!, null);
                  }}
                >
                  Any / Unassigned
                </button>
                {#if filteredAppOptions.length === 0}
                  <div class="app-empty">No matching apps</div>
                {:else}
                  {#each filteredAppOptions as app, idx (app.bundleId || app.name)}
                    <button
                      type="button"
                      class="app-option"
                      class:highlighted={idx === appHighlightIndex}
                      class:selected={selectedSlot.appBundleId === (app.bundleId ?? null) &&
                        selectedSlot.appName === app.name}
                      onmousedown={(e) => {
                        e.preventDefault();
                        selectAppForSlot(selectedSlot!, app);
                      }}
                    >
                      {app.name}
                    </button>
                  {/each}
                {/if}
              </div>
            {/if}
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="slot-x">X (%)</label>
              <input id="slot-x" type="number" min="0" max="99" bind:value={selectedSlot.xPct} />
            </div>
            <div class="field">
              <label for="slot-y">Y (%)</label>
              <input id="slot-y" type="number" min="0" max="99" bind:value={selectedSlot.yPct} />
            </div>
            <div class="field">
              <label for="slot-w">Width (%)</label>
              <input id="slot-w" type="number" min="1" max="100" bind:value={selectedSlot.widthPct} />
            </div>
            <div class="field">
              <label for="slot-h">Height (%)</label>
              <input id="slot-h" type="number" min="1" max="100" bind:value={selectedSlot.heightPct} />
            </div>
          </div>

          <button class="btn danger" onclick={() => removeSlot(selectedSlot!.id)}>
            Remove Slot
          </button>
        {:else}
          <p class="hint">Click a box on the screen preview to edit its app and size.</p>
        {/if}
      </aside>
    </div>
  {:else}
    <header class="toolbar">
      <div class="title-block">
        <h1>Window Layouts</h1>
        <span class="subtitle">Multi-app workspaces with hotkeys &amp; aliases</span>
      </div>
      <div class="actions">
        <button class="btn secondary" onclick={() => captureCurrentScreen(false)}>
          Capture Current Screen
        </button>
        <button class="btn primary" onclick={startNewLayout}>+ New Layout</button>
      </div>
    </header>

    {#if layouts.length === 0}
      <div class="empty">
        <p>No layouts saved yet.</p>
        <p class="hint">
          Click <strong>Capture Current Screen</strong> to save your open windows, or
          <strong>+ New Layout</strong> to build one visually.
        </p>
      </div>
    {:else}
      <div class="layout-list">
        {#each layouts as layout, index (layout.id)}
          <div
            class="layout-card"
            class:selected={selectedLayoutIndex === index}
            onclick={() => (selectedLayoutIndex = index)}
            ondblclick={() => editLayout(layout)}
            role="button"
            tabindex="0"
            onkeydown={(e) => {
              if (e.key === 'Enter') void applyLayout(layout.id);
            }}
          >
            <div class="mini-preview">
              {#each layout.slots.filter((s) => s.monitorIndex === 0) as slot (slot.id)}
                <div
                  class="mini-slot"
                  style:left="{slot.xPct}%"
                  style:top="{slot.yPct}%"
                  style:width="{slot.widthPct}%"
                  style:height="{slot.heightPct}%"
                  style:background-color="{slot.color}55"
                  style:border-color={slot.color}
                ></div>
              {/each}
            </div>
            <div class="card-info">
              <div class="card-title">{layout.name}</div>
              <div class="card-meta">
                {layout.slots.length} window{layout.slots.length === 1 ? '' : 's'} ·
                {layout.slots.map((s) => s.appName || 'Unassigned').join(', ')}
              </div>
            </div>
            <div class="card-actions">
              <button class="btn primary" onclick={() => applyLayout(layout.id)}>Apply</button>
              <button class="btn secondary" onclick={() => editLayout(layout)}>Edit</button>
              <button class="btn danger" onclick={() => deleteLayout(layout.id)}>Delete</button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .container {
    display: flex;
    flex-direction: column;
    height: 100vh;
    padding: 14px 16px;
    box-sizing: border-box;
    color: var(--text-primary, #e5e7eb);
    font-family: var(--font-sans, system-ui, sans-serif);
    gap: 12px;
  }

  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .title-block h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .subtitle {
    font-size: 12px;
    color: var(--text-secondary, #9ca3af);
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .name-input {
    flex: 1;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.14));
    background: var(--bg-secondary, rgba(255, 255, 255, 0.05));
    color: inherit;
    font-size: 13px;
  }

  .btn {
    padding: 6px 12px;
    border-radius: 6px;
    border: 1px solid transparent;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }

  .btn.primary {
    background: var(--accent, #3b82f6);
    color: #fff;
  }

  .btn.secondary {
    background: var(--bg-secondary, rgba(255, 255, 255, 0.08));
    color: inherit;
    border-color: var(--border-primary, rgba(255, 255, 255, 0.12));
  }

  .btn.danger {
    background: rgba(239, 68, 68, 0.15);
    color: #f87171;
    border-color: rgba(239, 68, 68, 0.3);
  }

  .editor-bar {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }

  .monitor-tabs,
  .editor-actions-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .presets-dropdown-wrap {
    position: relative;
    z-index: 35;
  }

  .presets-trigger {
    font-weight: 500;
  }

  .presets-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    min-width: 140px;
    border-radius: 6px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.18));
    background: var(--bg-elevated, #1e1e24);
    backdrop-filter: blur(20px);
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
    z-index: 50;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 4px;
  }

  .presets-menu-item {
    flex-shrink: 0;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-size: 12px;
    line-height: 1.3;
    cursor: pointer;
    white-space: nowrap;
  }

  .presets-menu-item:hover {
    background: rgba(59, 130, 246, 0.22);
  }

  .add-slot-btn {
    border-style: dashed;
    font-weight: 500;
  }

  .chip {
    padding: 4px 9px;
    border-radius: 5px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.14));
    background: transparent;
    color: inherit;
    font-size: 11px;
    cursor: pointer;
  }

  .chip.active {
    background: var(--accent, #3b82f6);
    border-color: var(--accent, #3b82f6);
    color: #fff;
  }

  .editor-body {
    display: grid;
    grid-template-columns: 1fr 220px;
    gap: 14px;
    flex: 1;
    min-height: 0;
  }

  .canvas-wrap {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
  }

  .canvas {
    position: relative;
    width: 100%;
    max-height: calc(100vh - 165px);
    aspect-ratio: 16 / 10;
    border-radius: 8px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.16));
    background: var(--bg-secondary, rgba(0, 0, 0, 0.25));
    overflow: hidden;
    user-select: none;
  }

  .slot-box {
    position: absolute;
    box-sizing: border-box;
    border: 2px solid;
    border-radius: 4px;
    padding: 6px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    cursor: grab;
    overflow: hidden;
  }

  .slot-box.selected {
    box-shadow: 0 0 0 2px #fff;
    z-index: 2;
  }

  .slot-label {
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .slot-dims {
    font-size: 10px;
    opacity: 0.8;
  }

  .resize-edge,
  .resize-corner {
    position: absolute;
    z-index: 3;
  }

  .resize-n {
    top: 0;
    left: 12px;
    right: 12px;
    height: 8px;
    cursor: ns-resize;
  }

  .resize-s {
    bottom: 0;
    left: 12px;
    right: 12px;
    height: 8px;
    cursor: ns-resize;
  }

  .resize-e {
    right: 0;
    top: 12px;
    bottom: 12px;
    width: 8px;
    cursor: ew-resize;
  }

  .resize-w {
    left: 0;
    top: 12px;
    bottom: 12px;
    width: 8px;
    cursor: ew-resize;
  }

  .resize-corner {
    width: 16px;
    height: 16px;
    z-index: 4;
  }

  .resize-nw {
    top: 0;
    left: 0;
    cursor: nwse-resize;
  }

  .resize-ne {
    top: 0;
    right: 0;
    cursor: nesw-resize;
  }

  .resize-sw {
    bottom: 0;
    left: 0;
    cursor: nesw-resize;
  }

  .resize-se {
    bottom: 0;
    right: 0;
    cursor: nwse-resize;
  }

  .resize-corner-indicator {
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 9px;
    height: 9px;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    pointer-events: none;
    opacity: 0.85;
  }

  .app-picker {
    position: relative;
    z-index: 30;
  }

  .app-search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .app-search-wrap input {
    width: 100%;
    padding-right: 24px;
  }

  .app-clear-btn {
    position: absolute;
    right: 4px;
    border: none;
    background: transparent;
    color: var(--text-secondary, #9ca3af);
    cursor: pointer;
    font-size: 14px;
    line-height: 1;
    padding: 2px 4px;
  }

  .app-clear-btn:hover {
    color: inherit;
  }

  .app-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    max-height: 200px;
    overflow-y: auto;
    border-radius: 6px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.18));
    background: var(--bg-elevated, #1e1e24);
    backdrop-filter: blur(20px);
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
    z-index: 50;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 4px;
  }

  .app-option {
    flex-shrink: 0;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-size: 12px;
    line-height: 1.3;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .app-option:hover,
  .app-option.highlighted {
    background: rgba(59, 130, 246, 0.22);
  }

  .app-option.selected {
    font-weight: 600;
  }

  .app-option.muted,
  .app-empty {
    color: var(--text-secondary, #9ca3af);
    font-size: 11px;
    padding: 5px 8px;
  }

  .inspector {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    border-radius: 8px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.12));
    background: var(--bg-secondary, rgba(255, 255, 255, 0.04));
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
  }

  .field input {
    padding: 5px 7px;
    border-radius: 5px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.14));
    background: var(--bg-primary, rgba(0, 0, 0, 0.25));
    color: inherit;
    font-size: 12px;
  }

  .grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .layout-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
  }

  .layout-card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px;
    border-radius: 8px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.12));
    background: var(--bg-secondary, rgba(255, 255, 255, 0.04));
    cursor: pointer;
  }

  .layout-card.selected {
    border-color: var(--accent, #3b82f6);
    background: rgba(59, 130, 246, 0.12);
  }

  .mini-preview {
    position: relative;
    width: 64px;
    height: 40px;
    border-radius: 4px;
    border: 1px solid var(--border-primary, rgba(255, 255, 255, 0.16));
    background: rgba(0, 0, 0, 0.2);
    flex-shrink: 0;
  }

  .mini-slot {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid;
    border-radius: 2px;
  }

  .card-info {
    flex: 1;
    min-width: 0;
  }

  .card-title {
    font-size: 13px;
    font-weight: 600;
  }

  .card-meta {
    font-size: 11px;
    color: var(--text-secondary, #9ca3af);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .card-actions {
    display: flex;
    gap: 6px;
  }

  .empty,
  .hint {
    font-size: 12px;
    color: var(--text-secondary, #9ca3af);
    margin: 0;
  }

  .empty {
    text-align: center;
    padding: 40px 20px;
  }

  .status-pill {
    align-self: center;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: rgba(59, 130, 246, 0.18);
    color: var(--text-primary, #e5e7eb);
    border: 1px solid rgba(59, 130, 246, 0.35);
  }
</style>
