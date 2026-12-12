import { test, expect, type Page } from '@playwright/test'
import { setupAuthMocks } from './helpers/mocks'
import { PHONE, expectNoSidewaysScroll } from './helpers/layout'

// Smoke test for the OC flow: MC creates → member applies → MC accepts → member sees the OC.
// The mocks are static, so each step loads the state the previous step leaves in the database
// (tests/db/conferences.test.ts checks the database side of each step).

async function recordWrites(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __writes: { method: string; url: string; body: string }[] }
    w.__writes = []
    const inner = window.fetch
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const method = (init?.method ?? 'GET').toUpperCase()
      if (method !== 'GET') w.__writes.push({ method, url, body: String(init?.body ?? '') })
      return inner.call(this, input, init)
    }
  })
}
const rpcBody = (page: Page, name: string) =>
  page.evaluate((n) => (window as unknown as { __writes: { url: string; body: string }[] }).__writes.find((w) => w.url.includes(`/rpc/${n}`))?.body ?? '', name)

const MC = { id: 'mc-1', name: 'AIESEC in Testland', member_code: '3FA9C21B', lc_code: '7C2E19AD', term_start: null, country_code: 'PT' }
const CONF = {
  id: 'conf-1', mc_id: 'mc-1', kind: 'wn_co', name: 'WNCo 2027', edition_year: 2027, starts_on: '2027-03-10', ends_on: '2027-03-13',
  venue: 'Test Venue', project_id: null, status: 'oc_open', registration_open: false,
}
const ROLE = { id: 'role-agenda', conference_id: 'conf-1', key: 'agenda', title: 'Agenda / Content', description: 'Builds the agenda.', seats: 2, sort_order: 2 }
const APPLICATION = {
  id: 'app-1', conference_id: 'conf-1', oc_role_id: 'role-agenda', second_role_id: null, oc_role: 'Agenda / Content', second_role: null,
  user_id: 'mock-user-id', project_id: 'project-abc', applicant_name: 'Casey Example', lc_name: 'AIESEC in Test City',
  motivation: 'I love building sessions.', experience: null, availability: null, answers: {}, status: 'applied', reviewer_notes: null,
  created_at: '2026-12-01T10:00:00Z', conference_name: 'WNCo 2027',
}

test.describe('Conferences: OC smoke', () => {
  test('1. the MC creates a conference', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { team_members: [], mcs: [MC], mc_members: [{ mc_id: 'mc-1', role: 'mcp' }], conferences: [] },
      rpc: { mc_dashboard: [], mc_linked_lcs: [], lcs_in_country: [], create_conference: 'conf-1' },
    })
    await recordWrites(page)
    await page.goto('/mc')
    await page.locator('[data-tour="mc-conferences"]').getByRole('button', { name: 'Create' }).click({ timeout: 15000 })
    await page.getByLabel('Kind').selectOption('wn_co')
    await page.getByLabel('Edition (year)').fill('2027')
    await expect(page.getByLabel('Name')).toHaveValue('WNCo 2027')
    await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click()
    await expect.poll(() => rpcBody(page, 'create_conference')).toContain('"p_kind":"wn_co"')
    expect(await rpcBody(page, 'create_conference')).toContain('"p_name":"WNCo 2027"')
    await expect(page).toHaveURL(/\/conferences\/conf-1/)
  })

  test('2. a member of a linked LC applies for the OC', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [CONF], conference_oc_roles: [ROLE], conference_members: [] },
      rpc: { my_oc_applications: [], apply_to_oc: 'app-1' },
    })
    await recordWrites(page)
    await page.goto('/conferences')
    await page.getByRole('button', { name: 'Apply for the OC' }).click({ timeout: 15000 })
    await page.getByLabel('Why you want this role').fill('I love building sessions.')
    await page.getByRole('button', { name: 'Send application' }).click()
    await expect.poll(() => rpcBody(page, 'apply_to_oc')).toContain('"p_oc_role_id":"role-agenda"')
    expect(await rpcBody(page, 'apply_to_oc')).toContain('I love building sessions.')
  })

  test('3. the MC accepts the application', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { team_members: [], conferences: [CONF], conference_oc_roles: [ROLE] },
      rpc: { is_conference_admin: true, is_conference_member: false, conference_role_key: null, conference_people: [], conference_applications: [APPLICATION], decide_oc_application: null },
    })
    await recordWrites(page)
    await page.goto('/conferences/conf-1')
    await page.getByRole('tab', { name: 'OC' }).click({ timeout: 15000 })
    await page.getByRole('region', { name: 'Applied' }).getByRole('button', { name: /Casey Example/ }).click()
    await expect(page.getByText('I love building sessions.')).toBeVisible()
    await page.getByRole('button', { name: 'Accept' }).click()
    await expect.poll(() => rpcBody(page, 'decide_oc_application')).toContain('"p_status":"accepted"')
  })

  test('4. the accepted member sees the conference under Your OC', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [{ ...CONF, status: 'planning' }], conference_oc_roles: [ROLE], conference_members: [{ conference_id: 'conf-1' }] },
      rpc: { my_oc_applications: [{ ...APPLICATION, status: 'accepted' }] },
    })
    await page.goto('/conferences')
    const link = page.locator('[data-tour="conferences-oc"]').getByRole('link', { name: 'Open WNCo 2027' })
    await expect(link).toBeVisible({ timeout: 15000 })
    await expect(link).toHaveAttribute('href', '/conferences/conf-1')
    await expect(page.getByRole('button', { name: 'Apply for the OC' })).toHaveCount(0)
  })
})

test.describe('Conferences: identity, days and timeline', () => {
  const base = { ...CONF, status: 'planning', main_message: 'Own It', objective_cultural: 'One national team' }
  const days = [
    { id: 'd0', conference_id: 'conf-1', day_index: 0, date: '2027-03-10', theme: null, focus: null, content: null, currents_track: null, key_message: null },
    { id: 'd1', conference_id: 'conf-1', day_index: 1, date: '2027-03-11', theme: 'Own your why', focus: null, content: null, currents_track: null, key_message: null },
  ]
  const timeline = [
    { id: 't1', conference_id: 'conf-1', track: 'agenda', title: 'Budget', starts_on: '2020-01-01', ends_on: '2020-01-10', owner_id: null, done: false, sort_order: 1 },
    { id: 't2', conference_id: 'conf-1', track: 'icomm', title: 'Takeover', starts_on: '2099-03-10', ends_on: '2099-03-13', owner_id: null, done: false, sort_order: 2 },
  ]

  test('the OC sees identity, day cards and a timeline with the overdue item flagged', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days, conference_timeline_items: timeline },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: 'agenda', conference_people: [] },
    })
    await page.goto('/conferences/conf-1')
    await expect(page.getByText('Own It')).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('article', { name: 'Day 1' })).toContainText('Own your why')
    await expect(page.getByRole('article', { name: 'Arrival' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit Day 1' })).toBeVisible()        // the OC edits days
    await page.getByRole('tab', { name: 'Timeline' }).click()
    await expect(page.getByText('1 overdue')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Budget: .*overdue$/ })).toBeVisible()
  })

  test('an LC member sees identity and days but no timeline and no edit buttons', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days },
      rpc: { is_conference_admin: false, is_conference_member: false, conference_role_key: null, conference_people: [] },
    })
    await page.goto('/conferences/conf-1')
    await expect(page.getByText('Own It')).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('article', { name: 'Day 1' })).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Timeline' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Edit/ })).toHaveCount(0)
  })
})

test.describe('Conferences: agenda and session outlines', () => {
  const base = { ...CONF, status: 'planning' }
  const days = [{ id: 'd1', conference_id: 'conf-1', day_index: 1, date: '2027-03-11', theme: 'Own your why', focus: null, content: null, currents_track: null, key_message: null }]
  const session = (id: string, title: string, f1: string | null) => ({
    id, conference_id: 'conf-1', day_id: 'd1', title, starts_at: '09:00:00', ends_at: '10:00:00', kind: 'plenary', audience: 'all', room: null,
    facilitator_1: f1, facilitator_2: null, facilitator_text: null, element: null, mood: null,
    outline_done: true, dry_run: false, ppt_done: false, wet_run: false, final_ppt_linked: false, needs_sent: false,
    slides_url: null, notes: null, objective: 'Set the tone', key_takeaways: null, methodology: null, materials: null,
  })

  test('the Agenda role adds a session by clicking an empty slot', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days, conference_sessions: [session('s1', 'Opening', null)] },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: 'agenda', conference_people: [] },
    })
    await recordWrites(page)
    await page.goto('/conferences/conf-1')
    await page.getByRole('tab', { name: 'Agenda' }).click({ timeout: 15000 })
    await expect(page.getByRole('button', { name: /^Opening, 09:00 to 10:00/ })).toBeVisible()
    const grid = page.getByRole('list', { name: 'Day 1 sessions' })
    const box = (await grid.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + 14 * 4 * 6 + 2)        // 14:00
    await expect(page.getByRole('dialog', { name: 'Add a session' })).toBeVisible()
    await expect(page.getByLabel('Starts')).toHaveValue('14:00')
    await page.getByLabel('Title').fill('Strategic Thinking')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __writes: { url: string; body: string }[] }).__writes
      .find((w) => w.url.includes('/rest/v1/conference_sessions'))?.body ?? '')).toContain('"title":"Strategic Thinking"')
  })

  test('the Agenda role drags a session to a new time', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days, conference_sessions: [session('s1', 'Opening', null)] },
      rpc: { is_conference_admin: true, is_conference_member: false, conference_role_key: null, conference_people: [] },
    })
    await recordWrites(page)
    await page.goto('/conferences/conf-1')
    await page.getByRole('tab', { name: 'Agenda' }).click({ timeout: 15000 })
    const block = page.getByRole('button', { name: /^Opening, 09:00 to 10:00/ })
    const b = (await block.boundingBox())!
    await page.mouse.move(b.x + 20, b.y + 10)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(b.x + 20, b.y + 10 + i * 7)     // 56px = 4 rows = 1 hour
    await page.mouse.up()
    await expect(page.getByRole('button', { name: /^Opening, 10:00 to 11:00/ })).toBeVisible()
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __writes: { method: string; url: string; body: string }[] }).__writes
      .find((w) => w.method === 'PATCH' && w.url.includes('/rest/v1/conference_sessions'))?.body ?? '')).toBe('{"starts_at":"10:00","ends_at":"11:00"}')
  })

  test('a facilitator edits their own outline and only reads the others', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days, conference_sessions: [session('s1', 'Opening', 'mock-user-id')], conference_session_blocks: [] },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: null, conference_people: [] },
    })
    await page.goto('/conferences/conf-1/sessions/s1')
    await expect(page.getByLabel('Objective')).toHaveValue('Set the tone', { timeout: 15000 })
    await expect(page.getByRole('button', { name: 'Save outline' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add block' })).toBeVisible()
  })

  test("someone else's session is read-only for a facilitator", async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days, conference_sessions: [session('s2', 'Closing', 'someone-else')], conference_session_blocks: [] },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: null, conference_people: [] },
    })
    await page.goto('/conferences/conf-1/sessions/s2')
    await expect(page.getByLabel('Objective')).toHaveValue('Set the tone', { timeout: 15000 })
    await expect(page.getByLabel('Objective')).not.toBeEditable()
    await expect(page.getByRole('button', { name: 'Save outline' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add block' })).toHaveCount(0)
  })
})

test.describe('Conferences: registration privacy', () => {
  const base = { ...CONF, status: 'registration_open', fee_amount: 100, fee_currency: 'EUR', service_charge_pct: 5 }
  const delegate = {
    registration_id: 'r1', user_id: 'u1', name: 'Casey Example', email: 'casey@example.com', lc_name: 'AIESEC in Test City', delegate_role: 'Member',
    phone: '+1 555 0100', dietary: 'Vegan', medical_notes: 'Private medical note', tshirt_size: 'M', emergency_contact_name: 'Pat Example',
    emergency_contact_phone: '+1 555 0199', fee_amount: '105.00', fee_currency: 'EUR', fee_status: 'unpaid', status: 'registered', created_at: '2027-01-01T00:00:00Z',
  }

  test('Finance sees every detail and records a payment', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE] },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: 'finance', conference_people: [], conference_delegates: [delegate], conference_feedback_summary: [], set_registration_status: null },
    })
    await recordWrites(page)
    await page.goto('/conferences/conf-1')
    await page.getByRole('tab', { name: 'Registration' }).click({ timeout: 15000 })
    await expect(page.getByText('Medical: Private medical note')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Fee', exact: true })).toHaveCount(0)              // settings are the MC's
    await page.getByLabel('Fee status for Casey Example').selectOption('paid')
    await expect.poll(() => rpcBody(page, 'set_registration_status')).toContain('"p_fee_status":"paid"')
  })

  test('the rest of the OC gets names, LCs and dietary needs only', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE] },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: 'logistics', conference_people: [],
        conference_catering: [{ name: 'Casey Example', lc_name: 'AIESEC in Test City', delegate_role: 'Member', dietary: 'Vegan' }],
        conference_delegates: [delegate], conference_feedback_summary: [] },
    })
    await recordWrites(page)
    await page.goto('/conferences/conf-1')
    await page.getByRole('tab', { name: 'Registration' }).click({ timeout: 15000 })
    await expect(page.getByRole('cell', { name: 'Casey Example' })).toBeVisible()
    await expect(page.getByText(/Private medical note|casey@example.com|\+1 555/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { __writes: { url: string }[] }).__writes.some((w) => w.url.includes('/rpc/conference_delegates')))).toBe(false)
  })

  test('a member registers through their LC, and the Summer LCP Conference is for presidents', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base, { ...base, id: 'conf-2', kind: 'summer_lcp', name: 'Summer LCP 2027' }], conference_oc_roles: [], conference_members: [], conference_registrations: [] },
      rpc: { my_oc_applications: [], register_for_conference: 'r1' },
    })
    await recordWrites(page)
    await page.goto('/conferences')
    await expect(page.getByText('Registration is for LC presidents.')).toBeVisible({ timeout: 15000 })
    await page.getByRole('button', { name: /^Register/ }).click()
    await expect(page.getByRole('dialog')).toContainText(/105[.,]00/)
    await expect(page.getByRole('dialog')).toContainText('never asks for card details')
    await page.getByLabel('Dietary needs').fill('Vegan')
    await page.getByLabel('Emergency contact').fill('Pat Example')
    await page.getByLabel('Their phone').fill('+1 555 0199')
    await page.getByRole('dialog').getByRole('button', { name: 'Register' }).click()
    const body = await (async () => { await expect.poll(() => rpcBody(page, 'register_for_conference')).toContain('conf-1'); return rpcBody(page, 'register_for_conference') })()
    expect(body).toContain('"p_project_id":"project-abc"')
    expect(body).toContain('"p_dietary":"Vegan"')
  })
})

test.describe('Conferences on a phone', () => {
  test.use({ viewport: PHONE })
  const base = { ...CONF, status: 'registration_open', main_message: 'Own It', fee_amount: 100, fee_currency: 'EUR', service_charge_pct: 5 }
  const days = [{ id: 'd1', conference_id: 'conf-1', day_index: 1, date: '2027-03-11', theme: 'Own your why', focus: null, content: null, currents_track: null, key_message: null }]
  const timeline = [{ id: 't1', conference_id: 'conf-1', track: 'agenda', title: 'Budget', starts_on: '2020-01-01', ends_on: '2020-01-10', owner_id: null, done: false, sort_order: 1 }]
  const delegate = {
    registration_id: 'r1', user_id: 'u1', name: 'Casey Example', email: 'casey@example.com', lc_name: 'AIESEC in Test City', delegate_role: 'Member',
    phone: '+1 555 0100', dietary: 'Vegan', medical_notes: null, tshirt_size: 'M', emergency_contact_name: 'Pat Example',
    emergency_contact_phone: '+1 555 0199', fee_amount: '105.00', fee_currency: 'EUR', fee_status: 'unpaid', status: 'registered', created_at: '2027-01-01T00:00:00Z',
  }

  test('every OC tab fits the screen', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [ROLE], conference_days: days, conference_timeline_items: timeline, conference_sessions: [], conference_session_blocks: [] },
      rpc: { is_conference_admin: false, is_conference_member: true, conference_role_key: 'finance', conference_people: [], conference_delegates: [delegate], conference_feedback_summary: [] },
    })
    await page.goto('/conferences/conf-1')
    await expect(page.getByText('Own It')).toBeVisible({ timeout: 15000 })
    await expectNoSidewaysScroll(page)
    for (const tab of ['Timeline', 'Agenda', 'Sessions', 'Registration']) {
      await page.getByRole('tab', { name: tab }).click()
      await page.waitForTimeout(300)
      await expectNoSidewaysScroll(page)
    }
  })

  test('an LC member can read the conference and register', async ({ page }) => {
    await setupAuthMocks(page, 'member', {
      tables: { conferences: [base], conference_oc_roles: [], conference_members: [], conference_registrations: [] },
      rpc: { my_oc_applications: [] },
    })
    await page.goto('/conferences')
    await expect(page.getByRole('button', { name: /^Register/ })).toBeVisible({ timeout: 15000 })
    await expectNoSidewaysScroll(page)
    await page.getByRole('button', { name: /^Register/ }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectNoSidewaysScroll(page)
  })
})
