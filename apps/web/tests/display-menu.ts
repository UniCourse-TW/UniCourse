import type { Page } from '@playwright/test';

/** Sorting, grouping and the compact view share one menu above the results. */
export const displayMenu = (page: Page) => page.locator('details[name=result-display]');

export async function openDisplay(page: Page) {
  const menu = displayMenu(page);
  if (!await menu.evaluate((el: HTMLDetailsElement) => el.open)) await menu.locator('summary').click();
}

export async function setCompact(page: Page, on: boolean) {
  await openDisplay(page);
  await page.getByRole('button', { name: on ? '精簡顯示' : '完整顯示' }).click();
  await page.keyboard.press('Escape');
}
