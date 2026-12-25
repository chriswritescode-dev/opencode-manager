import { beforeAll, describe, it, expect } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router-dom'
import { GeneralSettings } from './GeneralSettings'
import { readNewSessionDefault } from '@/components/session/newSessionDefault'
import { useSidebarServerStore } from '@/stores/sidebarServerStore'
import { renderWithProviders } from '@/test/render'
import { createSettingsServer } from '@/test/fixtures/settingsServer'
import { installPointerCapture, installWindowSize } from '@/test/browserFakes'
import type { FetchRoute, FetchRouteResult } from '@/test/fetchFake'
import type { VersionInfo } from '@/api/settings'

function LocationProbe() {
  const { pathname } = useLocation()
  return <p data-testid="location">{pathname}</p>
}

const VERSION: VersionInfo = {
  currentVersion: 'v1.2.3',
  latestVersion: null,
  updateAvailable: false,
  releaseUrl: null,
  releaseName: null,
}

const modelRoutes: FetchRoute[] = [
  { method: 'GET', path: '/api/providers/model-state', respond: () => ({ json: { recent: [], favorite: [], variant: {} } }) },
  { method: 'GET', path: '/api/opencode/api/provider', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/model', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/config', respond: () => ({ json: {} }) },
  { method: 'GET', path: '/api/opencode/api/model/default', respond: () => ({ json: { data: null } }) },
]

interface RenderOptions {
  version?: Partial<VersionInfo>
  patch?: () => FetchRouteResult | Promise<FetchRouteResult>
  width?: number
}

async function renderGeneral(options: RenderOptions = {}) {
  installWindowSize(options.width ?? 1024)
  const settings = createSettingsServer(
    {
      theme: 'dark',
      simpleChatMode: false,
      autoScroll: true,
      showReasoning: false,
      expandToolCalls: false,
      expandDiffs: true,
    },
    { patch: options.patch },
  )
  const result = renderWithProviders(<GeneralSettings />, {
    auth: false,
    theme: false,
    tts: false,
    fetchRoutes: [
      ...settings.routes,
      { method: 'GET', path: '/api/health/version', respond: () => ({ json: { ...VERSION, ...options.version } }) },
      ...modelRoutes,
    ],
  })
  await screen.findByRole('heading', { name: 'General Preferences' })
  return { ...result, settings }
}

function patchBodies(fetchFake: ReturnType<typeof renderWithProviders>['fetchFake']) {
  return fetchFake.findRequests('PATCH', '/api/settings').map((request) => request.body)
}

describe('GeneralSettings', () => {
  beforeAll(() => {
    installPointerCapture()
  })

  it('renders the compact heading row with version info and associated preference rows', async () => {
    await renderGeneral({
      version: { latestVersion: '1.3.0', updateAvailable: true, releaseUrl: 'https://example.com/release' },
    })

    expect(screen.getByRole('heading', { name: 'General Preferences' })).toBeInTheDocument()
    expect(await screen.findByText('v1.2.3')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'v1.3.0 available' })).toHaveAttribute('href', 'https://example.com/release')

    expect(screen.getByLabelText('Appearance')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Simple chat mode' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Auto-scroll' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Background session popups' })).toBeChecked()
    expect(screen.getByRole('combobox', { name: 'Transcript verbosity' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Show reasoning' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Group tool calls' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Expand tool calls' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Expand diffs' })).toBeChecked()

    expect(screen.getByRole('heading', { name: 'Change walkthrough' })).toBeInTheDocument()
    expect(screen.getByText('Walkthrough model')).toBeInTheDocument()
  })

  it('writes the theme and toggle preferences', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderGeneral()

    await user.click(screen.getByRole('combobox', { name: 'Appearance' }))
    await user.click(screen.getByRole('option', { name: 'Light' }))

    await user.click(screen.getByRole('switch', { name: 'Auto-scroll' }))

    expect(patchBodies(fetchFake)).toEqual([
      { preferences: { theme: 'light' } },
      { preferences: { autoScroll: false } },
    ])
  })

  it('persists the background session popups preference', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderGeneral()

    await user.click(screen.getByRole('switch', { name: 'Background session popups' }))

    expect(patchBodies(fetchFake)).toEqual([{ preferences: { backgroundSessionPopups: false } }])
  })

  it('persists custom background popup filters and updates the rule count', async () => {
    const user = userEvent.setup()
    const { fetchFake, settings } = await renderGeneral()

    expect(screen.queryByText(/\d+ rules?/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Ignored finished sessions/ }))
    const titleInput = screen.getByLabelText('Title prefixes')
    await user.type(titleInput, 'Loop:, loop:, audit:')
    await user.tab()
    await waitFor(() => expect(screen.getByText('2 rules')).toBeInTheDocument())
    expect(titleInput).toHaveValue('Loop:, audit:')

    const agentsInput = screen.getByLabelText('Agents')
    await user.type(agentsInput, 'pmd-*, *-loop')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByText('4 rules')).toBeInTheDocument())

    const metadataInput = screen.getByLabelText('Metadata keys')
    await user.type(metadataInput, 'projectmd.*')
    await user.tab()
    await waitFor(() => expect(screen.getByText('5 rules')).toBeInTheDocument())

    expect(patchBodies(fetchFake)).toEqual([
      {
        preferences: {
          backgroundSessionPopupFilters: {
            titlePrefixes: ['Loop:', 'audit:'],
            agents: [],
            metadataKeys: [],
          },
        },
      },
      {
        preferences: {
          backgroundSessionPopupFilters: {
            titlePrefixes: ['Loop:', 'audit:'],
            agents: ['pmd-*', '*-loop'],
            metadataKeys: [],
          },
        },
      },
      {
        preferences: {
          backgroundSessionPopupFilters: {
            titlePrefixes: ['Loop:', 'audit:'],
            agents: ['pmd-*', '*-loop'],
            metadataKeys: ['projectmd.*'],
          },
        },
      },
    ])
    expect(settings.preferences().backgroundSessionPopupFilters).toEqual({
      titlePrefixes: ['Loop:', 'audit:'],
      agents: ['pmd-*', '*-loop'],
      metadataKeys: ['projectmd.*'],
    })
  })

  it('hides the popup filter section when background session popups are turned off', async () => {
    const user = userEvent.setup()
    await renderGeneral()

    expect(screen.getByRole('button', { name: /Ignored finished sessions/ })).toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Background session popups' }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Ignored finished sessions/ })).not.toBeInTheDocument()
    })
  })

  it('defaults the color theme to Manager and persists a chosen OpenCode theme', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderGeneral()

    expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveTextContent('Manager')

    await user.click(screen.getByRole('combobox', { name: 'Theme' }))
    expect(screen.getByRole('option', { name: 'Manager' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'OpenCode' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'Dracula' }))

    expect(patchBodies(fetchFake)).toEqual([{ preferences: { colorTheme: 'dracula' } }])
  })

  it('defaults transcript verbosity to Medium and persists Low', async () => {
    const user = userEvent.setup()
    const { fetchFake } = await renderGeneral()

    expect(screen.getByRole('combobox', { name: 'Transcript verbosity' })).toHaveTextContent('Medium')

    await user.click(screen.getByRole('combobox', { name: 'Transcript verbosity' }))
    expect(screen.getByRole('option', { name: 'Low' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'High' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'Low' }))

    expect(patchBodies(fetchFake)).toEqual([{ preferences: { transcriptVerbosity: 'low' } }])
  })

  it('hides the verbosity, reasoning, tool call, and diff rows while simple chat mode is on', () => {
    const settings = createSettingsServer({ simpleChatMode: true })
    renderWithProviders(<GeneralSettings />, {
      auth: false,
      theme: false,
      tts: false,
      fetchRoutes: [
        ...settings.routes,
        { method: 'GET', path: '/api/health/version', respond: () => ({ json: VERSION }) },
        ...modelRoutes,
      ],
    })

    return waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Simple chat mode' })).toBeChecked()
      expect(screen.queryByRole('combobox', { name: 'Transcript verbosity' })).not.toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: 'Show reasoning' })).not.toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: 'Group tool calls' })).not.toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: 'Expand tool calls' })).not.toBeInTheDocument()
      expect(screen.queryByRole('switch', { name: 'Expand diffs' })).not.toBeInTheDocument()
    })
  })

  it('shows the saving state while preferences are updating', async () => {
    const user = userEvent.setup()
    await renderGeneral({ patch: () => new Promise<FetchRouteResult>(() => undefined) })

    await user.click(screen.getByRole('switch', { name: 'Auto-scroll' }))

    expect(await screen.findByText('Saving...')).toBeInTheDocument()
  })

  it('persists the new-session start preference on a phone viewport', async () => {
    const user = userEvent.setup()
    await renderGeneral({ width: 375 })

    expect(screen.getByRole('radio', { name: 'Most recent project' })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: 'Default project' }))

    expect(readNewSessionDefault()).toBe('default-directory')
  })

  it('hides the phone new-session start preference on desktop', async () => {
    await renderGeneral()

    expect(screen.queryByText('Choose which project the phone home opens with')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Most recent project' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Default project' })).not.toBeInTheDocument()
  })

  it('links to all schedules on the local server', async () => {
    const user = userEvent.setup()
    const settings = createSettingsServer({})
    renderWithProviders(
      <>
        <GeneralSettings />
        <LocationProbe />
      </>,
      {
        auth: false,
        theme: false,
        tts: false,
        fetchRoutes: [
          ...settings.routes,
          { method: 'GET', path: '/api/health/version', respond: () => ({ json: VERSION }) },
          ...modelRoutes,
        ],
      },
    )
    await screen.findByRole('heading', { name: 'General Preferences' })

    await user.click(screen.getByRole('button', { name: /All schedules/ }))

    expect(screen.getByTestId('location')).toHaveTextContent('/schedules')
  })

  it('hides the all schedules link on a linked server', async () => {
    useSidebarServerStore.setState({ serverId: 'srv_remote' })
    await renderGeneral()

    expect(screen.queryByRole('button', { name: /All schedules/ })).not.toBeInTheDocument()
  })
})
