import { test, expect, type Page } from '@playwright/test'
import { setupAuthMocks } from './helpers/mocks'

/** Make one kind of write fail. `refuse` answers like RLS does (no rows, no error); `error` answers 403. */
async function failWrites(page: Page, table: string, method: string, how: 'refuse' | 'error') {
  await page.addInitScript(({ table, method, how }) => {
    const inner = window.fetch
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      const m = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      if (url.includes(`/rest/v1/${table}`) && m === method) {
        return Promise.resolve(how === 'refuse'
          ? new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
          : new Response(JSON.stringify({ message: 'new row violates row-level security policy', code: '42501' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
      }
      return inner.call(this, input, init)
    }
  }, { table, method, how })
}

test('a refused invite revoke says so and keeps the invite listed', async ({ page }) => {
  await setupAuthMocks(page, 'president')
  await failWrites(page, 'invite_codes', 'DELETE', 'refuse')
  await page.goto('/settings#invite')
  await page.getByRole('button', { name: 'Advanced' }).click({ timeout: 15000 })
  const revoke = page.getByRole('button', { name: 'Revoke invite LC-ABCDEF' })
  await revoke.click({ timeout: 15000 })
  await expect(page.getByText(/Couldn't revoke the invite, so it still works/)).toBeVisible()
  await expect(page.getByText('Invite revoked.')).toHaveCount(0)
  await expect(revoke).toBeVisible()
})

test('a revoke that goes through still removes the invite', async ({ page }) => {
  await setupAuthMocks(page, 'president')
  await page.goto('/settings#invite')
  await page.getByRole('button', { name: 'Advanced' }).click({ timeout: 15000 })
  await page.getByRole('button', { name: 'Revoke invite LC-ABCDEF' }).click({ timeout: 15000 })
  await expect(page.getByText('Invite revoked.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Revoke invite LC-ABCDEF' })).toHaveCount(0)
})

test('a chat message that fails to send keeps the draft', async ({ page }) => {
  await setupAuthMocks(page, 'member')
  await failWrites(page, 'chat_messages', 'POST', 'error')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await page.getByRole('button', { name: /^Chat/ }).click({ timeout: 15000 })
  const dock = page.getByRole('dialog', { name: 'Messaging' })
  await dock.getByRole('button').filter({ hasText: 'Whole LC' }).click()
  const box = dock.getByPlaceholder(/^Message /)
  await box.fill('See you at the GA')
  await dock.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText(/Message not sent/)).toBeVisible()
  await expect(box).toHaveValue('See you at the GA')
})
