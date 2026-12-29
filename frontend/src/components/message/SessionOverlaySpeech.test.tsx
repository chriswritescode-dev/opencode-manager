import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { UserPreferences } from '@/api/types/settings'
import type { FetchRoute } from '@/test/fetchFake'
import { installSpeechSynthesis } from '@/test/browserFakes'
import { makeRepo, makeSettingsResponse, makeUserPreferences, makeScheduleRunWithContext } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { TTSProvider } from '@/contexts/TTSContext'
import { useTTS } from '@/hooks/useTTS'
import type { TTSContextValue } from '@/contexts/tts-context'
import {
  getTopSurface,
  hasModalSurface,
  useSessionSpeechScope,
  useSpeechSurface,
  useSpeechSurfaceStore,
} from '@/stores/speechSurfaceStore'
import { SpeechToggleButton } from './SpeechToggleButton'
import { GlobalSpeechPlayerBar } from './TextToSpeechMiniBar'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { SideDrawer, SideDrawerContent, SideDrawerHeader } from '@/components/ui/side-drawer'
import { ScheduleRunDrawer } from '@/components/schedules/ScheduleRunDrawer'
import { ToolSidePanel } from '@/components/navigation/ToolSidePanel'
import { FormPrompt } from '@/components/session/FormPrompt'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import type { ToolPanelState } from '@/hooks/useToolPanel'
import type { FormInfo } from '@opencode-manager/shared/opencode'

const speech = installSpeechSynthesis(['Test Voice'])
const UtteranceConstructor = globalThis.SpeechSynthesisUtterance

interface ValueRef<T> {
  current: T
}

const ttsRef: ValueRef<TTSContextValue | null> = { current: null }

function Consumer() {
  ttsRef.current = useTTS()
  return null
}

function ttsPreferences(enabled = true): UserPreferences {
  return makeUserPreferences({
    tts: {
      enabled,
      provider: 'builtin',
      autoPlay: false,
      endpoint: '',
      apiKey: '',
      voice: 'Test Voice',
      model: '',
      speed: 1,
    },
  })
}

function renderTts(ui: ReactNode, extraRoutes: readonly FetchRoute[] = [], route?: string) {
  return renderWithProviders(
    <TTSProvider>
      <Consumer />
      {ui}
    </TTSProvider>,
    {
      tts: false,
      route,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/settings',
          respond: () => ({ json: makeSettingsResponse({ preferences: ttsPreferences(true) }) }),
        },
        ...extraRoutes,
      ],
    },
  )
}

async function waitForTtsReady(
  queryClient: ReturnType<typeof renderWithProviders>['queryClient'],
): Promise<void> {
  await waitFor(() => expect(queryClient.getQueryData(['settings', 'default'])).toBeDefined())
  await waitFor(() => expect(ttsRef.current?.isEnabled).toBe(true))
}

function BaseSession() {
  const containerRef = useRef<HTMLDivElement>(null)
  useSessionSpeechScope()
  useSpeechSurface({
    id: 'session-main',
    getElement: () => containerRef.current,
    mode: 'session-messages',
    priority: 20,
    modal: false,
    enabled: true,
  })
  return (
    <div data-testid="base-session">
      <SpeechToggleButton
        surfaceId="session-main"
        getContainer={() => containerRef.current}
        mode="session-messages"
      />
      <div ref={containerRef}>
        <div data-message-id="m1" data-speech-role="assistant">
          <p>Base session sentence.</p>
        </div>
      </div>
    </div>
  )
}

function DialogWithSession({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <BaseSession />
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          onOpenChange?.(next)
        }}
      >
        <DialogContent>
          <DialogTitle className="sr-only">Overlay dialog</DialogTitle>
          <p>Dialog first sentence. Dialog second sentence.</p>
        </DialogContent>
      </Dialog>
      <GlobalSpeechPlayerBar />
    </>
  )
}

function BottomSheetWithSession({ onClose }: { onClose: () => void }) {
  return (
    <>
      <BaseSession />
      <BottomSheet isOpen onClose={onClose} ariaLabel="Test sheet">
        <p>Sheet first sentence. Sheet second sentence.</p>
      </BottomSheet>
      <GlobalSpeechPlayerBar />
    </>
  )
}

function SideDrawerWithSession() {
  const [open, setOpen] = useState(true)
  return (
    <>
      <BaseSession />
      <SideDrawer isOpen={open} onClose={() => setOpen(false)} ariaLabel="Test drawer">
        <SideDrawerHeader title="Drawer Title." onClose={() => setOpen(false)} />
        <SideDrawerContent>
          <p>Drawer body sentence.</p>
        </SideDrawerContent>
      </SideDrawer>
    </>
  )
}

const dockedPanelState: ToolPanelState = {
  activeTool: 'mcp',
  toggleTool: vi.fn(),
  closePanel: vi.fn(),
}

const inlineForm: FormInfo = {
  id: 'form-inline',
  sessionID: 'session-1',
  title: 'Continue',
  fields: [{ key: 'q0', title: 'Confirm', type: 'string' }],
}

function DockedToolPanelWithSession() {
  return (
    <>
      <BaseSession />
      <ToolSidePanel panel={dockedPanelState} filesBasePath={undefined} />
      <GlobalSpeechPlayerBar />
    </>
  )
}

function InlineFormWithSession() {
  return (
    <>
      <BaseSession />
      <KeyboardShortcutsProvider>
        <FormPrompt variant="dock" form={inlineForm} onReply={vi.fn()} onCancel={vi.fn()} />
      </KeyboardShortcutsProvider>
      <GlobalSpeechPlayerBar />
    </>
  )
}

async function flushOutsideListeners(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', UtteranceConstructor)
  useSpeechSurfaceStore.getState().reset()
  ttsRef.current = null
  speech.spoken.length = 0
  speech.cancel.mockClear()
  speech.pause.mockClear()
  speech.resume.mockClear()
})

describe('Session overlay speech surfaces', () => {
  it('shows only the dialog speaker icon over the base session and highlights dialog sentences', async () => {
    const { queryClient } = renderTts(<DialogWithSession />)
    await waitForTtsReady(queryClient)

    const dialog = screen.getByRole('dialog')
    await waitFor(() => {
      expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(1)
      expect(within(dialog).getByTestId('speech-toggle-button')).toBeInTheDocument()
    })
    expect(
      within(screen.getByTestId('base-session')).queryByTestId('speech-toggle-button'),
    ).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Read aloud' }))

    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(ttsRef.current?.activeSourceId).toMatch(/^dialog-/)
    expect(speech.spoken.map((entry) => entry.text)).toEqual(['Dialog first sentence.'])
    await waitFor(() => {
      const block = dialog.querySelector('[data-tts-active-block="true"]')
      expect(block?.textContent).toContain('Dialog first sentence.')
    })
  })

  it('keeps an open dialog mounted while controlling playback from the global bar', async () => {
    const onOpenChange = vi.fn()
    const { queryClient } = renderTts(<DialogWithSession onOpenChange={onOpenChange} />)
    await waitForTtsReady(queryClient)

    const dialog = screen.getByRole('dialog')
    const readButton = await within(dialog).findByRole('button', { name: 'Read aloud' })
    fireEvent.click(readButton)
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))

    const bar = await screen.findByTestId('tts-mini-bar')
    await flushOutsideListeners()

    const nextButton = within(bar).getAllByRole('button', { name: 'Next sentence' })[0]!
    fireEvent.pointerDown(nextButton)
    fireEvent.click(nextButton)
    await waitFor(() => expect(ttsRef.current?.sentenceIndex).toBe(1))

    const pauseButton = within(bar).getAllByRole('button', { name: 'Pause reading' })[0]!
    fireEvent.pointerDown(pauseButton)
    fireEvent.click(pauseButton)
    await waitFor(() => expect(ttsRef.current?.isPaused).toBe(true))

    const stopButton = within(bar).getAllByRole('button', { name: 'Stop reading' })[0]!
    fireEvent.pointerDown(stopButton)
    fireEvent.click(stopButton)
    await waitFor(() => expect(ttsRef.current?.isIdle).toBe(true))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it('shows only the bottom sheet speaker icon and highlights sheet sentences without dismissing on player controls', async () => {
    const onClose = vi.fn()
    const { queryClient } = renderTts(<BottomSheetWithSession onClose={onClose} />)
    await waitForTtsReady(queryClient)

    const sheet = screen.getByRole('dialog', { name: 'Test sheet' })
    await waitFor(() => {
      expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(1)
      expect(within(sheet).getByTestId('speech-toggle-button')).toBeInTheDocument()
    })

    fireEvent.click(within(sheet).getByRole('button', { name: 'Read aloud' }))
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(speech.spoken.map((entry) => entry.text)).toEqual(['Sheet first sentence.'])
    await waitFor(() => {
      const block = sheet.querySelector('[data-tts-active-block="true"]')
      expect(block?.textContent).toContain('Sheet first sentence.')
    })

    const bar = await screen.findByTestId('tts-mini-bar')
    await flushOutsideListeners()

    const pauseButton = within(bar).getAllByRole('button', { name: 'Pause reading' })[0]!
    fireEvent.pointerDown(pauseButton)
    fireEvent.click(pauseButton)
    await waitFor(() => expect(ttsRef.current?.isPaused).toBe(true))

    const stopButton = within(bar).getAllByRole('button', { name: 'Stop reading' })[0]!
    fireEvent.pointerDown(stopButton)
    fireEvent.click(stopButton)
    await waitFor(() => expect(ttsRef.current?.isIdle).toBe(true))

    expect(screen.getByRole('dialog', { name: 'Test sheet' })).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the session as the top surface when a docked tool panel registers and shows both speaker controls', async () => {
    const { queryClient } = renderTts(
      <DockedToolPanelWithSession />,
      [],
      '/repos/1/sessions/ses_1',
    )
    await waitForTtsReady(queryClient)

    await waitFor(() => expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(2))
    const panel = screen.getByRole('complementary', { name: 'MCP' })
    expect(within(panel).getByTestId('speech-toggle-button')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('base-session')).getByTestId('speech-toggle-button'),
    ).toBeInTheDocument()

    const surfaces = useSpeechSurfaceStore.getState().surfaces
    expect(surfaces.find((surface) => surface.mode === 'overlay')).toMatchObject({
      priority: 10,
      modal: false,
    })
    expect(getTopSurface(surfaces)?.id).toBe('session-main')
    expect(hasModalSurface(surfaces)).toBe(false)
  })

  it('keeps an inline form prompt non-modal so the global bar stays hidden and both speaker controls remain visible', async () => {
    const { queryClient } = renderTts(<InlineFormWithSession />)
    await waitForTtsReady(queryClient)

    await waitFor(() => expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(2))
    const sessionToggle = within(screen.getByTestId('base-session')).getByTestId('speech-toggle-button')
    const formToggle = screen
      .getAllByTestId('speech-toggle-button')
      .find((toggle) => toggle !== sessionToggle)
    if (!formToggle) throw new Error('expected the inline form speaker control to be visible')

    const surfaces = useSpeechSurfaceStore.getState().surfaces
    expect(surfaces.find((surface) => surface.mode === 'overlay')).toMatchObject({
      priority: 15,
      modal: false,
    })
    expect(hasModalSurface(surfaces)).toBe(false)

    fireEvent.click(formToggle)
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(speech.spoken.map((entry) => entry.text)).toEqual(['Continue'])
    expect(screen.queryByTestId('tts-mini-bar')).not.toBeInTheDocument()
  })

  it('shows only the side drawer speaker icon, highlights its sentences, and restores the session speaker on close', async () => {
    const { queryClient } = renderTts(<SideDrawerWithSession />)
    await waitForTtsReady(queryClient)

    const drawer = screen.getByRole('dialog', { name: 'Test drawer' })
    await waitFor(() => {
      expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(1)
      expect(within(drawer).getByTestId('speech-toggle-button')).toBeInTheDocument()
    })
    expect(
      within(screen.getByTestId('base-session')).queryByTestId('speech-toggle-button'),
    ).not.toBeInTheDocument()

    fireEvent.click(within(drawer).getByRole('button', { name: 'Read aloud' }))
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(speech.spoken.map((entry) => entry.text)).toEqual(['Drawer Title.'])
    await waitFor(() => {
      const block = drawer.querySelector('[data-tts-active-block="true"]')
      expect(block?.textContent).toContain('Drawer Title.')
    })

    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }))

    await waitFor(() => {
      expect(
        within(screen.getByTestId('base-session')).getByTestId('speech-toggle-button'),
      ).toBeInTheDocument()
      expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(1)
    })
  })

  it('lets the schedule run drawer read and highlight run output outside a session', async () => {
    const run = makeScheduleRunWithContext({
      id: 1,
      jobId: 7,
      repoId: 5,
      status: 'completed',
      startedAt: 0,
      finishedAt: 60_000,
      viewedAt: 123,
      createdAt: 0,
      jobName: 'Daily report',
      responseText: 'Run output first sentence. Run output second sentence.',
    })
    const repo = makeRepo({ id: 5, name: 'my-repo', localPath: 'repos/my-repo', fullPath: '/abs/repos/my-repo' })
    const { queryClient } = renderTts(
      <>
        <ScheduleRunDrawer
          run={run}
          open
          onClose={vi.fn()}
          onCancelRun={vi.fn()}
          cancelPending={false}
        />
        <GlobalSpeechPlayerBar />
      </>,
      [
        { method: 'GET', path: '/api/repos/5', respond: () => ({ json: repo }) },
        { method: 'GET', path: '/api/repos/5/schedules/7/runs/1', respond: () => ({ json: { run } }) },
        { method: 'POST', path: '/api/schedules/all/runs/:runId/viewed', respond: () => ({ json: { updated: true } }) },
      ],
    )
    await waitForTtsReady(queryClient)

    const drawer = screen.getByRole('dialog', { name: 'Daily report' })
    const toggle = await within(drawer).findByTestId('speech-toggle-button')
    expect(screen.getAllByTestId('speech-toggle-button')).toHaveLength(1)
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(0)

    fireEvent.click(toggle)
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(speech.spoken.map((entry) => entry.text)).toEqual(['Daily report'])

    const bar = await screen.findByTestId('tts-mini-bar')
    const nextButton = within(bar).getAllByRole('button', { name: 'Next sentence' })[0]!
    fireEvent.click(nextButton)

    await waitFor(() => expect(ttsRef.current?.currentText).toBe('Run output first sentence.'))
    expect(speech.spoken.map((entry) => entry.text)).toContain('Run output first sentence.')
    await waitFor(() => {
      const block = drawer.querySelector('[data-tts-active-block="true"]')
      expect(block?.textContent).toContain('Run output first sentence.')
    })
  })
})
