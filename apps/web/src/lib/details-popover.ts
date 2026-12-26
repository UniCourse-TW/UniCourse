/**
 * For a `<details>` whose content floats over the page: Escape closes it and returns focus to its summary,
 * and a press or keyboard focus outside closes it. Without JavaScript it stays a plain disclosure.
 * Use as `{@attach detailsPopover}`.
 */
export function detailsPopover(details: HTMLDetailsElement) {
  const outside = (target: EventTarget | null) => target instanceof Node && !details.contains(target);
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || !details.open) return;
    const inside = details.contains(document.activeElement);
    details.open = false;
    if (inside) details.querySelector('summary')?.focus({ preventScroll: true });
  }
  function onpointerdown(event: PointerEvent) {
    if (details.open && outside(event.target)) details.open = false;
  }
  function onfocusout(event: FocusEvent) {
    if (details.open && outside(event.relatedTarget)) details.open = false;
  }
  document.addEventListener('keydown', onkeydown);
  document.addEventListener('pointerdown', onpointerdown);
  details.addEventListener('focusout', onfocusout);
  return () => {
    document.removeEventListener('keydown', onkeydown);
    document.removeEventListener('pointerdown', onpointerdown);
    details.removeEventListener('focusout', onfocusout);
  };
}
