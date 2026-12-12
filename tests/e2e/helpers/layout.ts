import { expect, type Page } from '@playwright/test'

/** Phone-sized viewport used by the mobile checks. */
export const PHONE = { width: 390, height: 844 }

/**
 * Fails if the page scrolls sideways. Wide content is fine inside its own
 * horizontally scrolling box (tables, the agenda grid); the page itself must fit.
 */
export async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement
    const wide = [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > doc.clientWidth + 1 && getComputedStyle(el).position !== 'fixed')
      .filter((el) => !el.closest('[style*="overflow"]') || el.closest('[style*="overflow-x: auto"], [style*="overflow: auto"]') === null)
      .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className || ''} ${Math.round(el.getBoundingClientRect().right)}px`)
    return { scroll: doc.scrollWidth - doc.clientWidth, wide }
  })
  expect(overflow.scroll, `wider than the screen: ${overflow.wide.join(', ')}`).toBeLessThanOrEqual(1)
}
