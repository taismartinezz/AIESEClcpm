import { test, expect } from '@playwright/test'
import { setupAuthMocks } from './helpers/mocks'
import { PHONE, expectNoSidewaysScroll } from './helpers/layout'

// Members check the app on their phones: no page may scroll sideways at 390 px.
const PAGES = ['/', '/tasks', '/pipeline', '/goals', '/partners', '/outreach', '/attendance', '/tabling', '/finance',
  '/drive', '/handover', '/members', '/team', '/checkin', '/help', '/settings', '/mc', '/conferences']

test.use({ viewport: PHONE })

for (const path of PAGES) {
  test(`no sideways scroll on ${path}`, async ({ page }) => {
    const OGV = { id: 'dep-ogv', project_id: 'project-abc', name: 'Outgoing Global Volunteer', color: '#F85A40', vp_user_id: null, is_finance: false, sort_order: 1, products: ['ogv'] }
    await setupAuthMocks(page, 'president', { departments: [OGV] })
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(300)
    await page.screenshot({ path: `test-results/mobile${path === '/' ? '-dashboard' : path.replace(/\//g, '-')}.png`, fullPage: false })
    await expectNoSidewaysScroll(page)
  })
}

test('an unknown address shows a friendly page, not a blank screen', async ({ page }) => {
  await setupAuthMocks(page, 'president')
  await page.goto('/this-page-does-not-exist')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute('href', '/')
  await expectNoSidewaysScroll(page)
})
