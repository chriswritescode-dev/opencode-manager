import { AxeBuilder } from '@axe-core/playwright'
import { type Page } from '@playwright/test'
import { z } from 'zod'
import { MANAGER_COLOR_THEME_ID } from '../shared/src/themes'
import { test, expect } from './fixtures'
import { createMockRepo, createSession, startMockProvider, type MockProvider, type MockRepo } from './mockProvider'

const MOCK_PROVIDER_PORT = 5567
const MOCK_REPO_NAME = 'e2e-two-surface-mock-repo'

const SettingsResponseSchema = z.looseObject({
  preferences: z.record(z.string(), z.unknown()).optional(),
})

let mockProvider: MockProvider
let mockRepo: MockRepo

async function useManagerTheme(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/settings',
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const body = SettingsResponseSchema.parse(await response.json())
      await route.fulfill({
        response,
        json: {
          ...body,
          preferences: { ...body.preferences, theme: 'dark', colorTheme: MANAGER_COLOR_THEME_ID },
        },
      })
    },
  )
}

async function expectManagerTheme(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const raw = window.localStorage.getItem('ocm-appearance')
    if (!raw) return false
    const snapshot = JSON.parse(raw)
    return snapshot.dark === true && snapshot.tokens === null
  })
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished),
    ),
  )
}

async function runSurfaceAxe(page: Page, selector: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .include(selector)
    .withRules(['color-contrast', 'target-size'])
    .analyze()

  expect(results.violations).toEqual([])
  expect(results.passes.map((rule) => rule.id)).toEqual(
    expect.arrayContaining(['color-contrast', 'target-size']),
  )
}

async function openDraftForMockRepo(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByTestId('new-session-draft')).toBeVisible()
  await expect(page.getByTestId('draft-project-stack')).toBeVisible()
  await page.getByRole('button', { name: 'All Projects' }).click()

  const picker = page.getByRole('dialog', { name: 'Choose a project' })
  await expect(picker).toBeVisible()
  await picker.getByRole('option', { name: new RegExp(MOCK_REPO_NAME) }).click()
  await expect(picker).toBeHidden()
  await expect(page.getByPlaceholder('Send a message...')).toBeVisible()
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

test.beforeAll(async () => {
  mockProvider = await startMockProvider(MOCK_PROVIDER_PORT)
  mockRepo = await createMockRepo(MOCK_REPO_NAME, MOCK_PROVIDER_PORT)
  mockProvider.setReply('Reply from the two-surface mock provider.')
})

test.afterAll(async () => {
  if (mockProvider) {
    await mockProvider.close()
  }
})

test.describe('phone two-surface shell', () => {
  test('home renders the new session draft without a global tab bar', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByTestId('new-session-draft')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'New session' })).toBeVisible()
    await expect(page.locator('nav[aria-label="Primary navigation"]')).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: 'Schedule navigation' })).toHaveCount(0)
  })

  test('drawer opens with session navigation and passes color-contrast and target-size', async ({ page }) => {
    await useManagerTheme(page)
    await page.goto('/')
    await expect(page.getByTestId('new-session-draft')).toBeVisible()
    await expectManagerTheme(page)

    await page.getByRole('button', { name: 'Open sessions' }).click()

    const drawer = page.getByRole('dialog', { name: 'Sessions' })
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'New Session' })).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()

    await runSurfaceAxe(page, '[role="dialog"][aria-label="Sessions"]')
  })

  test('composer passes color-contrast and target-size and a draft prompt starts a session', async ({ page }) => {
    await useManagerTheme(page)
    await openDraftForMockRepo(page)
    await expectManagerTheme(page)

    await runSurfaceAxe(page, '[data-testid="composer-input-row"]')

    const composer = page.getByPlaceholder('Send a message...')
    await composer.fill('Start from the draft composer')
    await page.locator('[data-submit-prompt]').click()

    await page.waitForURL(new RegExp(`/repos/${mockRepo.id}/sessions/ses`), { timeout: 60_000 })
    await expect(page.getByRole('button', { name: /^Session details:/ })).toBeVisible()
  })

  test('session header opens the details sheet and the actions menu lists routine actions', async ({
    page,
    request,
  }) => {
    const sessionId = await createSession(request, mockRepo.fullPath)
    await page.goto(`/repos/${mockRepo.id}/sessions/${sessionId}`)

    const detailsTrigger = page.getByRole('button', { name: /^Session details:/ })
    await expect(detailsTrigger).toBeVisible()
    await detailsTrigger.click()

    const sheet = page.getByRole('dialog', { name: 'Session details' })
    await expect(sheet).toBeVisible()
    for (const tile of ['Pin', 'Unread', 'Mute', 'Compact', 'Fork']) {
      await expect(sheet.getByRole('button', { name: tile, exact: true })).toBeVisible()
    }

    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    await page.getByRole('button', { name: 'Session actions' }).click()
    for (const action of ['Compact', 'Fork', 'Export']) {
      await expect(page.getByRole('menuitem', { name: action, exact: true })).toBeVisible()
    }
  })
})

test.describe('desktop workspace', () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false })

  test('home keeps the repository list and the desktop sidebar without drawer markup', async ({ page, repo }) => {
    await page.goto('/')

    await expect(page.getByRole('heading', { name: repo.name })).toBeVisible()
    await expect(page.locator('aside[aria-label="Sidebar"]')).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Sessions' })).toHaveCount(0)
    await expect(page.locator('[data-drawer-card]')).toHaveCount(0)
  })

  test('session page keeps the tool side panel without drawer markup', async ({ page, repo }) => {
    await page.goto(`/repos/${repo.id}/sessions/${repo.sessionId}`)

    await expect(page.getByTestId('session-header-region')).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Tools' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open sessions' })).toHaveCount(0)
    await expect(page.locator('[data-drawer-card]')).toHaveCount(0)
  })
})
