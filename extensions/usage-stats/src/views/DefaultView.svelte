<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    ActionContext,
    type IActionService,
    type IFeedbackService,
  } from 'asyar-sdk/contracts';
  import type { ExtensionContext } from 'asyar-sdk/view';
  import manifest from '../../manifest.json';
  import { usageStatsState } from '../usageStatsState.svelte';

  interface Props {
    context: ExtensionContext;
    extensionId?: string;
  }

  let { context, extensionId = manifest.id }: Props = $props();

  const actions = $derived(context.getService<IActionService>('actions'));
  const feedback = $derived(context.getService<IFeedbackService>('feedback'));
  const SEND_ACTION_ID = $derived(`${extensionId}:send-now`);

  let stats = $derived(usageStatsState.stats);
  let hasUsage = $derived(!!stats && stats.top.length > 0);
  let maxCount = $derived(stats && stats.top.length ? stats.top[0].count : 0);

  function plural(n: number, one: string, many: string): string {
    return n === 1 ? one : many;
  }

  async function handleSendNow(): Promise<void> {
    try {
      const count = await usageStatsState.sendNow();
      if (count === null) return;
      void feedback.report({
        kind: 'manual',
        severity: 'success',
        retryable: false,
        context: {
          message: `Sent ${count} ${plural(count, 'event', 'events')}`,
        },
      });
    } catch (e) {
      void feedback.report({
        kind: 'manual',
        severity: 'error',
        retryable: false,
        context: { message: 'Failed to send usage. Please try again.' },
        developerDetail: String(e),
      });
    }
  }

  let registeredActionId: string | null = null;

  onMount(() => {
    void usageStatsState.load();
    registeredActionId = SEND_ACTION_ID;
    actions.registerAction({
      id: registeredActionId,
      title: 'Send usage now',
      label: 'Send usage now',
      description: "Send today's anonymous usage snapshot to Asyar now",
      icon: 'icon:cloud-upload',
      category: 'Usage Stats',
      extensionId,
      context: ActionContext.EXTENSION_VIEW,
      primary: true,
      execute: handleSendNow,
    });
  });

  onDestroy(() => {
    if (registeredActionId) {
      actions.unregisterAction(registeredActionId);
    }
  });
</script>

<div class="usage-view">
  <div class="usage-body custom-scrollbar">
    {#if stats && hasUsage}
      <div class="usage-card">
        <div class="usage-hero">
          <div class="stat-tile">
            <div class="stat-value accent">{stats.totalLaunches}</div>
            <div class="stat-label">
              <asyar-icon name="activity" size={13}></asyar-icon>
              <span>{plural(stats.totalLaunches, 'Launch', 'Launches')}</span>
            </div>
          </div>

          <div class="stat-tile divided">
            <div class="stat-value">{stats.activeDays}</div>
            <div class="stat-label">
              <asyar-icon name="history" size={13}></asyar-icon>
              <span>{plural(stats.activeDays, 'Active day', 'Active days')}</span>
            </div>
          </div>
        </div>
      </div>

      <section class="usage-section">
        <div class="section-header">Most used</div>
        <div class="usage-list">
          {#each stats.top as item, i (item.id)}
            {@const fraction = maxCount ? Math.max(0, Math.min(1, item.count / maxCount)) : 0}
            <div class="ranked-row">
              <div class="rank">{i + 1}</div>
              <div class="content">
                <div class="row-head">
                  <span class="title truncate">{item.label ?? item.id}</span>
                  <span class="value">{item.count}</span>
                </div>
                {#if item.label}
                  <span class="subtitle truncate">{item.id}</span>
                {/if}
                <div class="meter-track">
                  <div class="meter-fill" style="width: {fraction * 100}%"></div>
                </div>
              </div>
            </div>
          {/each}
        </div>
      </section>
    {:else}
      <div class="empty-state">
        <div class="empty-state-message">No usage yet</div>
        <div class="empty-state-description">
          Run some commands and your stats will appear here.
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .usage-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }

  .usage-body {
    display: flex;
    flex-direction: column;
    padding: var(--space-5);
    overflow-y: auto;
    flex: 1;
  }

  .usage-card {
    padding: var(--space-6);
    border-radius: var(--radius-lg);
    margin-bottom: var(--space-6);
    border: 1px solid var(--border-color);
    background-color: var(--bg-secondary);
    flex-shrink: 0;
  }

  .usage-hero {
    display: flex;
    align-items: stretch;
    gap: var(--space-6);
  }

  .stat-tile {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .stat-tile.divided {
    border-left: 1px solid var(--separator);
    padding-left: var(--space-6);
  }

  .stat-value {
    font-size: var(--font-size-display);
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.02em;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .stat-value.accent {
    color: var(--accent-primary);
  }

  .stat-label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-tertiary);
  }

  .usage-section {
    display: flex;
    flex-direction: column;
  }

  .section-header {
    font-size: var(--font-size-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-tertiary);
    margin-bottom: var(--space-2);
    padding: 0 var(--space-4);
  }

  .usage-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .ranked-row {
    display: flex;
    align-items: baseline;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-4);
    border-radius: var(--radius-lg);
    transition: background-color var(--transition-normal);
  }

  .ranked-row:hover {
    background-color: var(--bg-hover);
  }

  .rank {
    flex-shrink: 0;
    width: var(--size-sm);
    text-align: right;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: var(--font-size-sm);
    color: var(--text-tertiary);
  }

  .content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .row-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .title {
    min-width: 0;
    font-size: var(--font-size-base);
    font-weight: 600;
    color: var(--text-primary);
  }

  .value {
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: var(--font-size-lg);
    font-weight: 600;
    color: var(--text-primary);
  }

  .subtitle {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
  }

  .truncate {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meter-track {
    width: 100%;
    height: 3px;
    border-radius: var(--radius-full, 9999px);
    background-color: var(--bg-tertiary, rgba(128, 128, 128, 0.16));
    overflow: hidden;
  }

  .meter-fill {
    height: 100%;
    border-radius: inherit;
    background-color: var(--accent-primary);
    transition: width var(--transition-normal);
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: var(--space-2);
    padding: var(--space-6);
    width: 100%;
    min-height: 100%;
  }

  .empty-state-message {
    font-size: var(--font-size-md, 15px);
    font-weight: 600;
    color: var(--text-primary);
  }

  .empty-state-description {
    max-width: 240px;
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
  }
</style>
