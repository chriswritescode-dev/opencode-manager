import { describe, it, expect } from 'vitest'
import { ChartColumn, Gauge } from 'lucide-react'
import { buildNavModel, buildToolItems } from './moreDrawerItems'

describe('buildToolItems', () => {
  it('leads every route with the Sessions tool', () => {
    for (const path of ['/', '/repos/42', '/repos/42/sessions/abc', '/assistant', '/schedules']) {
      const [first] = buildToolItems(path)
      expect(first.key).toBe('sessions')
      expect(first.label).toBe('Sessions')
      expect(first.panelTool).toBe('sessions')
    }
  })

  it('returns the session route items without home and account entries', () => {
    expect(buildToolItems('/repos/42/sessions/abc').map((item) => item.key)).toEqual([
      'sessions',
      'files',
      'mcp',
      'skills',
      'reset-permissions',
      'schedules',
      'source-control',
      'terminal',
      'walkthrough',
      'actions',
      'preview',
      'session-usage',
      'multi-runs',
      'secrets',
    ])
  })

  it('returns the linked-server session tools for the tool rail', () => {
    expect(buildToolItems('/servers/srv_kitchen/sessions/abc').map((item) => item.key)).toEqual([
      'sessions',
      'files',
      'mcp',
      'skills',
      'source-control',
      'terminal',
      'session-usage',
      'multi-runs',
      'server-schedules',
    ])
  })

  it('returns the linked-server project tools for the tool rail', () => {
    expect(buildToolItems('/servers/srv_kitchen/projects').map((item) => item.key)).toEqual([
      'sessions',
      'files',
      'mcp',
      'skills',
      'source-control',
      'terminal',
    ])
  })

  it('returns the home route tools', () => {
    expect(buildToolItems('/').map((item) => item.key)).toEqual(['sessions', 'all-schedules', 'files'])
  })

  it('marks the local session mobile tools with their dialog and surface', () => {
    const items = buildToolItems('/repos/42/sessions/abc')
    const multiRuns = items.find((item) => item.key === 'multi-runs')
    const secrets = items.find((item) => item.key === 'secrets')

    expect(multiRuns?.dialog).toBe('multiRuns')
    expect(multiRuns?.surface).toBe('mobile')
    expect(secrets?.dialog).toBe('secrets')
    expect(secrets?.surface).toBe('mobile')
    expect(secrets?.label).toBe('Secrets & Variables')
  })

  it('marks the linked-server session mobile tools with their dialog and surface', () => {
    const items = buildToolItems('/servers/srv_kitchen/sessions/abc')
    const multiRuns = items.find((item) => item.key === 'multi-runs')
    const schedules = items.find((item) => item.key === 'server-schedules')

    expect(multiRuns?.dialog).toBe('multiRuns')
    expect(multiRuns?.surface).toBe('mobile')
    expect(schedules?.dialog).toBe('serverSchedules')
    expect(schedules?.surface).toBe('mobile')
  })

  it('does not add mobile session tools to the assistant session', () => {
    expect(buildToolItems('/repos/0/sessions/abc').map((item) => item.key)).not.toContain('multi-runs')
  })

  it.each(['/repos/42/sessions/abc', '/repos/0/sessions/abc', '/servers/srv_kitchen/sessions/abc'])(
    'exposes Session usage through the shared dialog param on %s',
    (path) => {
      const usage = buildToolItems(path).find((item) => item.key === 'session-usage')
      expect(usage?.label).toBe('Session usage')
      expect(usage?.icon).toBe(Gauge)
      expect(usage?.dialog).toBe('usage')
      expect(usage?.panelTool).toBeUndefined()
    },
  )

  it.each(['/', '/repos/42', '/schedules', '/repos/42/schedules', '/servers/srv_kitchen/projects', '/assistant'])(
    'does not add Session usage to %s',
    (path) => {
      expect(buildToolItems(path).map((item) => item.key)).not.toContain('session-usage')
    },
  )

  it('does not add mobile session tools to project routes', () => {
    expect(buildToolItems('/repos/42').map((item) => item.key)).not.toContain('multi-runs')
  })

  it.each(['/repos/42', '/assistant'])('opens schedules in the panel on %s', (path) => {
    expect(buildToolItems(path).find((item) => item.key === 'schedules')?.panelTool).toBe('schedules')
  })

  it('exposes the repo Secrets tool through the shared dialog param', () => {
    const secrets = buildToolItems('/repos/42').find((item) => item.key === 'secrets')
    expect(secrets?.dialog).toBe('secrets')
    expect(secrets?.panelTool).toBeUndefined()
  })

  it.each(['/schedules', '/repos/42/schedules'])('returns only the Sessions tool on %s', (path) => {
    expect(buildToolItems(path).map((item) => item.key)).toEqual(['sessions'])
  })

  it.each(['/', '/repos/42', '/repos/42/sessions/abc', '/servers/srv_kitchen/sessions/abc'])(
    'never exposes usage as a tool on %s',
    (path) => {
      expect(buildToolItems(path).map((item) => item.key)).not.toContain('usage')
    },
  )
})

describe('buildNavModel', () => {
  it.each([
    '/',
    '/repos/5',
    '/repos/5/sessions/abc',
    '/repos/5/assistant',
    '/assistant',
    '/schedules',
    '/repos/5/schedules',
    '/unknown/path',
  ])('returns only the assistant primary CTA for %s', (path) => {
    const model = buildNavModel(path)
    expect(model.primary).toHaveLength(1)
    expect(model.primary[0].key).toBe('assistant')
    expect(model.primary[0].to).toBe('/assistant')
    expect(model.primary[0].variant).toBe('secondary')
  })

  it('leads the nav items with Home', () => {
    const model = buildNavModel('/repos/42')
    expect(model.items[0].key).toBe('home')
    expect(model.items[0].label).toBe('Home')
    expect(model.items[0].to).toBe('/')
  })

  it('places Usage with the ChartColumn icon before Settings in the base items', () => {
    const model = buildNavModel('/repos/42')
    const tail = model.items.slice(-3)
    expect(tail.map((item) => item.key)).toEqual(['usage', 'settings', 'logout'])
    expect(tail[0].label).toBe('Usage')
    expect(tail[0].icon).toBe(ChartColumn)
    expect(tail[0].to).toBeUndefined()
    expect(tail[0].dialog).toBeUndefined()
    expect(tail[0].panelTool).toBeUndefined()
  })
})
