<script lang="ts">
  import { tick } from 'svelte';
  import type { BlockedTime } from '@unicourse/api-client';
  import { clock, weekdays } from './calendar';

  let { blocks = $bindable() }: { blocks: BlockedTime[] } = $props();
  const presets = [
    { label: '週五全空', day: 5, start: 0, end: 1440 },
    { label: '週三下午保留', day: 3, start: 720, end: 1080 }
  ];
  let day = $state(1);
  let start = $state('12:00');
  let end = $state('13:00');
  let error = $state('');
  let list: HTMLUListElement;
  let custom: HTMLElement;

  function indexOf({ day, start, end }: BlockedTime) {
    return blocks.findIndex((b) => b.day === day && b.start === start && b.end === end);
  }

  function remove(index: number) {
    blocks.splice(index, 1);
    error = '';
  }

  async function removeFromList(index: number) {
    remove(index);
    await tick();
    const next = list.querySelectorAll('button')[Math.min(index, blocks.length - 1)];
    (next ?? custom).focus();
  }

  function addCustom() {
    add({ day, start: minutes(start), end: end === '00:00' ? 1440 : minutes(end) });
  }

  // Enter in a time field belongs to this editor, not the outer "產生課表" form.
  function confirmTime(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    addCustom();
  }

  function add({ day, start, end }: BlockedTime) {
    if (!(start >= 0 && start < end && end <= 1440)) {
      error = '請設定開始與結束時間，結束必須晚於開始。跨日請分兩段設定。';
    } else if (indexOf({ day, start, end }) >= 0) {
      error = '已保留這段時間。';
    } else if (blocks.length >= 32) {
      error = '最多保留 32 個時段，請先移除部分時段。';
    } else {
      blocks.push({ day, start, end });
      blocks.sort((a, b) => a.day - b.day || a.start - b.start);
      error = '';
    }
  }

  function minutes(time: string) {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
  }
</script>

<section aria-label="不可上課時段" id="blocks" tabindex="-1">
  <h3>不可上課時段</h3>
  <div class="presets">
    {#each presets as preset}
      {@const index = indexOf(preset)}
      <button type="button" aria-pressed={index >= 0} onclick={() => index >= 0 ? remove(index) : add(preset)}>
        {preset.label}
      </button>
    {/each}
  </div>

  <ul bind:this={list} aria-live="polite" aria-label="已保留時段">
    {#each blocks as block, index}
      {@const label = weekdays[block.day - 1] + ' ' + clock(block.start) + '–' + clock(block.end)}
      <li><span class="ui-tabular">{label}</span>
        <button type="button" aria-label={`移除 ${label}`} onclick={() => removeFromList(index)}>移除</button>
      </li>
    {/each}
  </ul>

  <details>
    <summary bind:this={custom}>自訂時段</summary>
    <div class="custom">
      <label>星期<select bind:value={day}>{#each weekdays as label, i}<option value={i + 1}>{label}</option>{/each}</select></label>
      <label>開始<input type="time" aria-describedby="times-help" onkeydown={confirmTime} oninput={() => error = ''} bind:value={start} /></label>
      <label>結束<input type="time" aria-describedby="times-help" onkeydown={confirmTime} oninput={() => error = ''} bind:value={end} /></label>
    </div>
    <p id="times-help">結束選 00:00 表示到當天結束。整天請將開始和結束都設為 00:00。</p>
    <button type="button" onclick={addCustom}>加入時段</button>
  </details>
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  h3 { margin: 0 0 var(--space-2); font-size: var(--t-md); }
  .presets [aria-pressed="true"]::before { content: '✓ '; }
  .presets { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  ul { padding: 0; margin: var(--space-2) 0 0; list-style: none; }
  li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); border-block-end: 1px solid var(--line); }
  li button { flex: none; border-color: transparent; background: transparent; }
  summary { padding-block: var(--space-3); min-height: var(--target-min); font-weight: 650; color: var(--brand-ink); cursor: pointer; }
  .custom { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr)); gap: var(--space-2); }
  p { margin: var(--space-2) 0; font-size: var(--t-sm); color: var(--muted); }
  p[role="alert"] { color: var(--down); }
</style>
