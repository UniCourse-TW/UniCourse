<script lang="ts">
  import { page } from '$app/state';

  let { sections }: { sections: { id: string; label: string }[] } = $props();
  let nav = $state<HTMLElement>();
  let strip = $state<HTMLDivElement>();
  let current = $state<string>();
  let clippedStart = $state(false);
  let clippedEnd = $state(false);

  function updateEdges() {
    if (!strip) return;
    clippedStart = strip.scrollLeft > 1;
    clippedEnd = strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1;
  }

  $effect(() => {
    const header = document.querySelector('.site-header');
    if (!nav || !strip || !header) return;
    const siteHeader = header;
    const links = nav;
    const anchors = sections.map(({ id }) => document.getElementById(id));
    const initial = page.url.hash.slice(1);

    function update() {
      const edge = siteHeader.getBoundingClientRect().bottom + links.offsetHeight;
      let active = sections.find(({ id }) => id === initial)?.id ?? sections[0]?.id;
      if (links.getBoundingClientRect().top > edge) active = sections[0]?.id;
      for (const [index, anchor] of anchors.entries()) {
        if (anchor && anchor.getBoundingClientRect().top <= edge + 24) active = sections[index].id;
      }
      if (window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
        active = sections.at(-1)?.id ?? active;
      }
      current = active;
    }

    const observer = new ResizeObserver(() => {
      update();
      updateEdges();
    });
    observer.observe(header);
    observer.observe(links.parentElement!);
    observer.observe(strip);
    window.addEventListener('scroll', update, { passive: true });
    update();
    updateEdges();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', update);
    };
  });
</script>

<!-- Plain jump links: `aria-current` tells assistive tech where the reader is, but no link looks pressed. -->
<nav aria-label="本頁段落" bind:this={nav} class:clippedStart class:clippedEnd>
  <div class="strip" bind:this={strip} onscroll={updateEdges}>
    {#each sections as { id, label }, index (id)}
      <a href={`#${id}`} aria-current={(current ? current === id : index === 0) ? 'location' : undefined}>
        {label} ↓
      </a>
    {/each}
  </div>
</nav>

<style>
  .strip { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--space-3); }
  a {
    display: inline-flex;
    align-items: center;
    gap: .25em;
    min-block-size: var(--target-min);
    min-inline-size: var(--target-min);
    color: var(--brand-ink);
    font-size: var(--t-base);
    font-weight: 600;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: .2em;
    white-space: nowrap;
  }
  a:hover { text-decoration-thickness: 2px; }
  a:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-offset); }
  @media (min-width: 40.0625rem) { nav { grid-area: links; align-self: start; justify-self: end; } }
  @media (max-width: 40rem) {
    nav { position: sticky; inset-block-start: var(--shell-height, 0px); z-index: 5; margin-inline: -4px; background: var(--bg); }
    .strip { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: thin; padding-inline: 4px; }
    nav.clippedStart::before, nav.clippedEnd::after { content: ''; position: absolute; inset-block: 0; inline-size: 1rem; pointer-events: none; }
    nav.clippedStart::before { inset-inline-start: 0; background: linear-gradient(to right, var(--bg), transparent); }
    nav.clippedEnd::after { inset-inline-end: 0; background: linear-gradient(to left, var(--bg), transparent); }
    a { flex: none; }
  }
  /* Large text: the jump links scroll away with the page instead of covering it. */
  :global(html[data-large-text]) nav { position: static; }
</style>
