<script lang="ts">
  /** A meeting time whose clock ranges never split across lines: 「（11:10–12:00）」 stays in one piece with its brackets. */
  let { text }: { text: string } = $props();
</script>

{#each text.split(/(（?\d{2}:\d{2}–\d{2}:\d{2}[）、]?)/u) as part, i (i)}{#if i % 2}<span>{part}</span>{:else}{part}{/if}{/each}

<style>
  span { white-space: nowrap; }
</style>
