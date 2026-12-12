import { test, expect } from '@playwright/test'
import { RELEASES } from '../../src/lib/help'

// Use the real browser preview backend, without intercepting application data.
test.beforeEach(async ({ page }) => {
  await page.addInitScript((releaseId) => {
    for (const role of ['president', 'vp', 'member', 'mc']) {
      localStorage.setItem(`aiesec_tour_v5:${role}`, '1')
    }
    localStorage.setItem('aiesec_seen_release', releaseId)
  }, RELEASES[0].id)
})

const routes = ['/', '/tasks', '/chat', '/reminders', '/scheduling', '/pipeline', '/outreach',
  '/goals', '/partners', '/team', '/members', '/attendance', '/tabling', '/finance', '/drive',
  '/handover', '/checkin', '/help', '/settings', '/profile', '/mc', '/conferences', '/conferences/41000000-0000-4000-8000-000000000001', '/privacy']

for (const mobile of [false, true]) {
  test(`all demo routes render without crashes or overflow (${mobile ? 'mobile' : 'desktop'})`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    for (const route of routes) {
      const response = await page.goto(route)
      expect(response?.status(), route).toBe(200)
      await expect(page.locator('h1').first(), route).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: route }).toBeLessThanOrEqual(1)
      expect(errors, route).toEqual([])
    }
  })
}

test('creates a task, changes its status in list view, and resets sample data on reload', async ({ page }) => {
  await page.goto('/tasks')
  await page.getByRole('button', { name: 'Add Task', exact: true }).click()
  await page.getByPlaceholder('Task title').fill('QA demo task')
  await page.getByRole('button', { name: 'Add task', exact: true }).last().click()
  await expect(page.getByText('QA demo task', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const row = page.getByRole('row').filter({ hasText: 'QA demo task' })
  await row.getByRole('button', { name: 'Status: To do' }).click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(row.getByRole('button', { name: 'Status: Done' })).toBeVisible()
  await page.reload()
  await expect(page.getByText('QA demo task', { exact: true })).toHaveCount(0)
})

test('sends a chat message through the preview backend', async ({ page }) => {
  await page.goto('/chat')
  const input = page.getByRole('textbox', { name: 'Message Whole LC' })
  await input.fill('QA message in sample LC')
  await input.press('Enter')
  await expect(page.getByText('QA message in sample LC', { exact: true })).toBeVisible()
  await expect(input).toHaveValue('')
})

test('submits and edits the current check-in', async ({ page }) => {
  await page.goto('/checkin')
  const scores = page.getByRole('radio', { name: '4: Agree', exact: true })
  await expect(scores).toHaveCount(6)
  for (const score of await scores.all()) await score.check()
  await page.getByRole('button', { name: 'Submit', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Thanks, your check-in is in.' })).toBeVisible()
  await page.getByRole('radio', { name: '5: Strongly agree', exact: true }).first().check()
  await page.getByRole('button', { name: 'Update my answers', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your answers were updated.' })).toBeVisible()
})

test('search opens an in-session task and closing it does not reopen it', async ({ page }) => {
  await page.goto('/tasks')
  await page.getByRole('button', { name: 'Add Task', exact: true }).click()
  await page.getByPlaceholder('Task title').fill('Searchable QA task')
  await page.getByRole('button', { name: 'Add task', exact: true }).last().click()
  await expect(page.getByText('Searchable QA task', { exact: true })).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder('Search tasks, reminders, the Drive, chat…').fill('Searchable QA')
  await page.getByRole('dialog', { name: 'Search', exact: true }).getByRole('button').filter({ hasText: 'Searchable QA task' }).click()
  await expect(page).toHaveURL(/openTask=/)
  await expect(page.getByRole('heading', { name: 'Searchable QA task', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close panel', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Searchable QA task', exact: true })).toHaveCount(0)
  await expect(page).not.toHaveURL(/openTask=/)
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder('Search tasks, reminders, the Drive, chat…').fill('Searchable QA')
  await page.getByRole('dialog', { name: 'Search', exact: true }).getByRole('button').filter({ hasText: 'Searchable QA task' }).click()
  await expect(page.getByRole('heading', { name: 'Searchable QA task', exact: true })).toBeVisible()
})

test('the chosen chat channel survives navigating away and back', async ({ page }) => {
  await page.goto('/chat')
  await page.getByRole('button', { name: 'Kwame Mensah', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Kwame Mensah', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await expect(page).not.toHaveURL(/\/chat/)
  // Chat opens from the top bar: its dock links to the full page.
  await page.getByRole('banner').getByRole('button', { name: /^Chat/ }).click()
  await page.getByRole('link', { name: 'Open Chat', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Kwame Mensah', exact: true })).toBeVisible()
})

test('availability autosaves keyboard edits and survives tab changes', async ({ page }) => {
  await page.goto('/scheduling')
  await page.getByRole('button', { name: 'Availability', exact: true }).click()
  const slot = page.getByRole('button', { name: 'Mon 9:00 AM', exact: true })
  await expect(slot).toBeVisible()
  const before = await slot.getAttribute('aria-pressed')
  await slot.focus()
  await slot.press('Space')
  await expect(slot).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true')
  await expect(page.getByText('✓ Saved', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await page.getByRole('button', { name: 'Availability', exact: true }).click()
  await expect(slot).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true')
  await expect(page.getByText('Saving…', { exact: true })).toHaveCount(0)
})

test('the president has one menu (no "More"), and collapsing the sidebar is remembered on its own', async ({ page }) => {
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  for (const item of ['Dashboard', 'Tasks', 'Chat', 'Reminders', 'Calendar', 'Pipeline', 'Partners', 'People', 'Finance', 'Drive', 'Check-in']) {
    await expect(nav.getByRole('link', { name: item, exact: true })).toBeVisible()
  }
  await expect(nav.getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('aiesec_nav_collapsed'))).toBe('true')
  await page.getByRole('button', { name: 'Expand sidebar', exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem('aiesec_nav_collapsed'))).toBe('false')
})

test('the demo WNCo 2027 shows its identity, days and timeline', async ({ page }) => {
  await page.goto('/conferences/41000000-0000-4000-8000-000000000001')
  await expect(page.getByText('Own It', { exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Day 2' })).toContainText('Own your role')
  await page.getByRole('tab', { name: 'Timeline' }).click()
  await expect(page.getByRole('table', { name: 'Timeline chart' })).toBeVisible()
  await expect(page.getByText(/overdue/).first()).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/timeline.png`, fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
})

test('the demo agenda lays out parallel sessions, tracks prep and opens an outline', async ({ page }) => {
  await page.goto('/conferences/41000000-0000-4000-8000-000000000001')
  await page.getByRole('tab', { name: 'Agenda' }).click()
  await expect(page.getByRole('button', { name: /^Opening, 09:00 to 10:00/ })).toBeVisible()
  const boxes = await Promise.all(['oGV', 'iGT', 'TM'].map(async (fn) => page.getByRole('button', { name: new RegExp(`^Functional: ${fn},`) }).boundingBox()))
  expect(new Set(boxes.map((b) => Math.round(b!.x))).size).toBe(3)          // side by side
  expect(new Set(boxes.map((b) => Math.round(b!.y))).size).toBe(1)          // same time
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/agenda.png`, fullPage: true })
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await expect(page.getByText(/Prep \d+% done/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Facilitator load' })).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sessions.png`, fullPage: true })
  await page.getByRole('link', { name: 'Opening' }).click()
  await expect(page.getByLabel('Objective')).toHaveValue(/Set the tone/)
  await expect(page.getByText('60 of 60 minutes planned.')).toBeVisible()
  await expect(page.getByText(/End with the compulsory buffer|The blocks add up/)).toHaveCount(0)   // ends with the buffer, adds up
  await expect(page.getByLabel('Outline')).toBeChecked()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/session.png`, fullPage: true })
})

test('the demo registration: team totals and CSV, registering from the LC, and covering a fee', async ({ page }) => {
  await page.goto('/conferences/41000000-0000-4000-8000-000000000001')
  await page.getByRole('tab', { name: 'Registration' }).click()
  await expect(page.getByText('Delegates pay')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Delegates (7)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Daily feedback' })).toBeVisible()
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/registration.png`, fullPage: true })

  await page.goto('/conferences')
  await page.getByRole('button', { name: /^Register/ }).click()
  await page.getByLabel('Emergency contact').fill('Sample Contact')
  await page.getByLabel('Their phone').fill('+1 555 0100')
  await page.getByRole('dialog').getByRole('button', { name: 'Register' }).click()
  await expect(page.getByText(/^Registered as/)).toBeVisible()

  const row = page.getByRole('row', { name: /Bastian Oyelaran/ })
  await row.getByRole('button', { name: 'Cover with LC funds' }).click()
  await page.getByRole('button', { name: 'Cover fee' }).click()
  await expect(row).toContainText('Covered by LC')
})
