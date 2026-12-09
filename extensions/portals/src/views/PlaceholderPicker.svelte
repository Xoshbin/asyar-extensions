<script lang="ts">
  interface PlaceholderDef {
    id: string;
    label: string;
    token: string;
    description: string;
  }

  const PLACEHOLDERS: PlaceholderDef[] = [
    {
      id: 'argument',
      label: 'Argument',
      token: 'argument',
      description: 'Dynamic query or argument passed when opening the portal',
    },
    {
      id: 'clipboard',
      label: 'Clipboard',
      token: 'Clipboard',
      description: 'The current text contents of your clipboard',
    },
    {
      id: 'selected-text',
      label: 'Selected Text',
      token: 'Selected Text',
      description: 'The currently selected text in any app',
    },
    {
      id: 'uuid',
      label: 'UUID',
      token: 'uuid',
      description: 'A randomly generated UUID v4',
    },
    {
      id: 'date',
      label: 'Date',
      token: 'Date',
      description: 'Today\'s date (supports format, e.g. {Date format="YYYY-MM-DD"})',
    },
    {
      id: 'time',
      label: 'Time',
      token: 'Time',
      description: 'Current time (supports format, e.g. {Time format="HH:mm"})',
    },
    {
      id: 'date-time',
      label: 'Date & Time',
      token: 'Date & Time',
      description: 'Today\'s date and time',
    },
    {
      id: 'weekday',
      label: 'Weekday',
      token: 'Weekday',
      description: 'Current day name',
    },
  ];

  interface Props {
    onInsert: (token: string) => void;
    onClose: () => void;
  }

  let { onInsert, onClose }: Props = $props();
  let highlightedIndex = $state(0);

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      highlightedIndex = Math.min(highlightedIndex + 1, PLACEHOLDERS.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      highlightedIndex = Math.max(highlightedIndex - 1, 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const p = PLACEHOLDERS[highlightedIndex];
      if (p) {
        onInsert(p.token);
        onClose();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="picker-popover" role="listbox" aria-label="Insert Placeholder">
  <div class="picker-header">
    <span>Insert Placeholder</span>
    <button type="button" class="picker-close" onclick={onClose} aria-label="Close">×</button>
  </div>
  <div class="picker-list">
    {#each PLACEHOLDERS as p, i (p.id)}
      <button
        type="button"
        class="picker-item"
        class:highlighted={highlightedIndex === i}
        role="option"
        aria-selected={highlightedIndex === i}
        onmouseenter={() => (highlightedIndex = i)}
        onclick={() => {
          onInsert(p.token);
          onClose();
        }}
      >
        <span class="picker-item-title">{p.label}</span>
        <span class="picker-item-token">{`{${p.token}}`}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .picker-popover {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(100% + var(--space-1));
    z-index: var(--z-dropdown);
    background: var(--bg-popup);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-popup);
    padding: var(--space-2);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    max-height: 240px;
    overflow-y: auto;
  }
  .picker-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-xs);
    font-weight: 600;
    color: var(--text-tertiary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .picker-close {
    background: none;
    border: none;
    color: var(--text-tertiary);
    font-size: var(--font-size-md);
    line-height: 1;
    cursor: default;
    padding: 0 var(--space-1);
  }
  .picker-close:hover {
    color: var(--text-primary);
  }
  .picker-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .picker-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: var(--font-size-sm);
    text-align: left;
    cursor: default;
  }
  .picker-item.highlighted,
  .picker-item:hover {
    background: var(--bg-hover);
  }
  .picker-item-title {
    font-weight: 500;
  }
  .picker-item-token {
    font-family: var(--font-mono);
    font-size: var(--font-size-xs);
    color: var(--accent-primary);
  }
</style>
