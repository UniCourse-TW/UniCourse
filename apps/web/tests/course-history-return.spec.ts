import { expect, test } from '@playwright/test';

test('a new course page restores the expanded term and scroll position from its browser entry', async ({ page }) => {
  await page.goto('/?term=all#history', { waitUntil: 'networkidle' });
  // The seed has only two terms. Mount the real page with a history taller than the folded page.
  const result = await page.evaluate(async ({ svelte, route }) => {
    const { mount, unmount, tick } = await import(svelte);
    const { default: Course } = await import(route);
    const rows = Array.from({ length: 30 }, (_, i) => ({
      term: `${115 - Math.floor(i / 2)}-${2 - i % 2}`, current: i === 0, enrolled: null, capacity: null,
      offerings: [{ id: String(i + 1), active: true }], offeringCount: 1, instructors: [], instructorCount: 0
    }));
    const course = {
      id: '1', courseCode: 'DEMO', school: 'demo', schoolName: '示範大學', title: '示範課程',
      term: rows[0].term, active: true, instructors: [], schedule: [], importedAt: '2026-12-01T00:00:00Z'
    };
    const data = { course, history: { available: true, rows }, shortlist: { ids: [], source: 'local' } };
    const target = document.createElement('div');
    document.body.append(target);
    const render = () => mount(Course, { target, props: { data, form: null } });
    const oldest = () => target.querySelector<HTMLElement>('a[href="/courses/30"]')!;
    const first = render();
    await tick();
    const folded = first.snapshot.capture();
    target.querySelector<HTMLInputElement>('input.expand')!.click();
    await tick();
    oldest().scrollIntoView({ block: 'center', behavior: 'instant' });
    const top = scrollY;
    const saved = first.snapshot.capture();
    await unmount(first);

    const fresh = render();
    await tick();
    scrollTo({ top, behavior: 'instant' });
    const clampedTop = scrollY;
    // The router moves focus to #history in a timeout and reapplies its pre-expansion position.
    setTimeout(() => scrollTo({ top: clampedTop, behavior: 'instant' }));
    await fresh.snapshot.restore(saved);
    await new Promise((resolve) => setTimeout(resolve));
    const returned = oldest().getClientRects().length > 0 && Math.abs(scrollY - top) < 1;
    await fresh.snapshot.restore(folded);
    await tick();
    const closed = oldest().getClientRects().length === 0;
    await unmount(fresh);
    return { clamped: clampedTop < top, returned, closed };
  }, { svelte: '/@id/svelte', route: '/src/routes/courses/[id]/+page.svelte' });
  expect(result).toEqual({ clamped: true, returned: true, closed: true });
});
