<script lang="ts">
  import { savedAtLabel, type CachedList } from './offline-cache';

  interface Props {
    list: CachedList;
    /** Heading text, e.g. 「上次查到的班次」. */
    title: string;
    /** One sentence on what this is and what still works. */
    note: string;
    level?: 2 | 3;
  }

  let { list, title, note, level = 2 }: Props = $props();
  const uid = $props.id();
</script>

<!-- Shown only while the catalog is unreachable: the copy this browser kept from its last successful read. -->
<section class="offline" aria-labelledby={`${uid}-title`}>
  <svelte:element this={`h${level}`} id={`${uid}-title`} class="title">{title}</svelte:element>
  <p class="note">{note}<span class="saved">（這個瀏覽器在 <time datetime={list.savedAt}>{savedAtLabel(list.savedAt)}</time> 保存）</span></p>
  <ul>
    {#each list.items as item (item.id)}
      <li>
        <p class="name"><strong>{item.title}</strong><span class="meta">{item.schoolName}・<span class="mono">{item.term}</span>{#if item.classCode}・班次 <span class="mono">{item.classCode}</span>{/if}</span></p>
        <p class="facts">
          <span>{item.instructors.length ? item.instructors.join('、') : '教師未公布'}</span>
          {#each item.schedule as line, index (index)}<span>{line}</span>{:else}<span>時間未公布</span>{/each}
        </p>
        {#if item.sourceUrl}<a class="source" href={item.sourceUrl} target="_blank" rel="noopener noreferrer">校方課程頁<span aria-hidden="true"> ↗</span><span class="sr-only">：{item.title}（外部網站）</span></a>{/if}
      </li>
    {/each}
  </ul>
</section>

<style>
  .offline { margin-block-start: var(--space-4); padding: var(--space-3) var(--space-4); border: 1px dashed var(--control-line); border-radius: var(--radius-panel); background: var(--panel); }
  .title { margin: 0; font-size: var(--t-md); }
  .note { margin: var(--space-1) 0 var(--space-2); color: var(--ink-2); font-size: var(--t-base); }
  .saved { color: var(--muted); }
  ul { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 var(--space-3); align-items: center; padding-block: var(--space-2); border-block-start: 1px solid var(--line); }
  .name, .facts { grid-column: 1; margin: 0; }
  .name { display: flex; flex-wrap: wrap; gap: 0 var(--space-2); align-items: baseline; }
  .meta { color: var(--ink-2); font-size: var(--t-sm); }
  .facts { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); color: var(--ink-2); font-size: var(--t-sm); }
  .mono { font-family: var(--font-mono); }
  .source { grid-column: 2; grid-row: 1 / span 2; display: inline-flex; align-items: center; min-block-size: var(--target-min); padding-inline: var(--space-2); color: var(--brand-ink); font-size: var(--t-sm); font-weight: 600; white-space: nowrap; }
  .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 40rem) {
    li { grid-template-columns: 1fr; }
    .source { grid-column: 1; grid-row: auto; justify-self: start; padding-inline: 0; }
  }
</style>
