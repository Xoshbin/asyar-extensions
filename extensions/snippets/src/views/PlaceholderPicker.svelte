<script lang="ts">
  interface PlaceholderDef {
    id: string;
    label: string;
    token: string;
    description: string;
  }

  const PLACEHOLDERS: PlaceholderDef[] = [
    {
      id: 'selected-text',
      label: 'Selected Text',
      token: 'Selected Text',
      description: 'The currently selected text in any app',
    },
    {
      id: 'clipboard',
      label: 'Clipboard',
      token: 'Clipboard',
      description: 'The current text contents of your clipboard',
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
      description: 'Today\'s date and time (supports format, e.g. {Date & Time format="YYYY-MM-DD HH:mm"})',
    },
    {
      id: 'weekday',
      label: 'Weekday',
      token: 'Weekday',
      description: 'Current day name (supports format, e.g. {Weekday format="EEE"})',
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

  function handleItemClick(token: string) {
    onInsert(token);
    onClose();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="placeholder-picker">
  <div class="picker-header">Insert Placeholder</div>
  <ul class="picker-list custom-scrollbar" role="listbox">
    {#each PLACEHOLDERS as placeholder, i (placeholder.id)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <li
        class="picker-item"
        class:highlighted={i === highlightedIndex}
        role="option"
        aria-selected={i === highlightedIndex}
        onclick={() => handleItemClick(placeholder.token)}
        onmouseenter={() => {
          highlightedIndex = i;
        }}
      >
        <span class="picker-label">{placeholder.label}</span>
        <span class="picker-description">{placeholder.description}</span>
      </li>
    {/each}
  </ul>
</div>

<style>
  .placeholder-picker {
    position: absolute;
    z-index: 40;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    background: var(--bg-popup, var(--bg-secondary));
    border: 1px solid var(--border-color);
    border-radius: var(--radius-md);
    box-shadow: 0 8px 24px var(--shadow-color, rgba(0, 0, 0, 0.28));
    overflow: hidden;
  }

  .picker-header {
    padding: var(--space-2) var(--space-5);
    font-size: var(--font-size-xs);
    color: var(--text-secondary);
    font-weight: 600;
    border-bottom: 1px solid var(--border-color);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .picker-list {
    list-style: none;
    margin: 0;
    padding: var(--space-1);
    max-height: 190px;
    overflow-y: auto;
  }

  .picker-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }

  .picker-item.highlighted {
    background: var(--bg-selected, var(--bg-hover));
  }

  .picker-label {
    font-size: var(--font-size-sm);
    font-weight: 500;
    color: var(--text-primary);
  }

  .picker-description {
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
  }
</style>
