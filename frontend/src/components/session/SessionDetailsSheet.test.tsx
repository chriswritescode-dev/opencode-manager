import { useState } from 'react'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi } from 'vitest'
import type { SessionSandboxState } from '@opencode-manager/shared/schemas'
import { installWindowSize } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeSession } from '@/test/fixtures/api'
import type { FetchRoute } from '@/test/fetchFake'
import type { SessionActions } from './sessionActions'
import { SessionDetailsSheet, type SessionDetailsSheetProps } from './SessionDetailsSheet'

const baseProps: SessionDetailsSheetProps = {
  open: true,
  onOpenChange: vi.fn(),
  title: 'Fix the header',
  remote: false,
  project: 'oc-manager',
  onRename: vi.fn(() => Promise.resolve()),
}

function createDeferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function failingRename(error = new Error('nope')) {
  return vi.fn(() => Promise.reject(error))
}

function renderSheet(overrides: Partial<SessionDetailsSheetProps> = {}) {
  installWindowSize(1024)
  return render(<SessionDetailsSheet {...baseProps} {...overrides} />)
}

describe('SessionDetailsSheet', () => {
  it('lists the local session details', () => {
    renderSheet({ branch: 'feat/header', directory: '/abs/repos/oc-manager' })

    expect(screen.getByText('Session details')).toBeInTheDocument()
    expect(screen.getByText('Fix the header')).toBeInTheDocument()
    expect(screen.getByText('Local')).toBeInTheDocument()
    expect(screen.getByText('oc-manager')).toBeInTheDocument()
    expect(screen.getByText('feat/header')).toBeInTheDocument()
    expect(screen.getByText('/abs/repos/oc-manager')).toBeInTheDocument()
  })

  it('shows the linked server name and marks the session as remote', () => {
    renderSheet({ remote: true, serverName: 'Kitchen' })

    expect(screen.getByText('Kitchen')).toBeInTheDocument()
  })

  it('falls back to a remote server label without a server name', () => {
    renderSheet({ remote: true })

    expect(screen.getByText('Remote server')).toBeInTheDocument()
  })

  it('omits branch and directory rows when they are unknown', () => {
    renderSheet({ branch: null })

    expect(screen.queryByText('Branch')).not.toBeInTheDocument()
    expect(screen.queryByText('Directory')).not.toBeInTheDocument()
  })

  it('falls back to an untitled session label', () => {
    renderSheet({ title: '   ' })

    expect(screen.getByText('Untitled Session')).toBeInTheDocument()
  })

  it('prefills the rename field with the raw title', () => {
    renderSheet({ title: '  Raw title  ' })

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))

    expect(screen.getByLabelText('Session title')).toHaveValue('  Raw title  ')
  })

  it('leaves the rename field empty when the session has no title', () => {
    renderSheet({ title: undefined })

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))

    expect(screen.getByLabelText('Session title')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('disables Save while the trimmed draft is empty', () => {
    renderSheet()

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    fireEvent.change(screen.getByLabelText('Session title'), { target: { value: '   ' } })

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('saves the trimmed title and leaves edit mode on success', async () => {
    const user = userEvent.setup()
    const onRename = vi.fn(() => Promise.resolve())
    renderSheet({ onRename })

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.clear(screen.getByLabelText('Session title'))
    await user.type(screen.getByLabelText('Session title'), '  New name  ')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(onRename).toHaveBeenCalledWith('New name')
    expect(screen.queryByLabelText('Session title')).not.toBeInTheDocument()
    expect(screen.getByText('Fix the header')).toBeInTheDocument()
  })

  it('saves on Enter', async () => {
    const onRename = vi.fn(() => Promise.resolve())
    renderSheet({ onRename })

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    fireEvent.change(screen.getByLabelText('Session title'), { target: { value: 'Entered' } })
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('Session title'), { key: 'Enter' })
    })

    expect(onRename).toHaveBeenCalledWith('Entered')
  })

  it('ignores Enter while an IME composition is active', () => {
    const onRename = vi.fn(() => Promise.resolve())
    renderSheet({ onRename })

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const input = screen.getByLabelText('Session title')
    fireEvent.change(input, { target: { value: 'にほんご' } })
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })

    expect(onRename).not.toHaveBeenCalled()
  })

  it('shows the rename failure inline', async () => {
    const user = userEvent.setup()
    renderSheet({ onRename: failingRename() })

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Rename failed')).toBeInTheDocument()
    expect(screen.getByLabelText('Session title')).toBeInTheDocument()
  })

  it('cancels editing and clears the rename error', async () => {
    const user = userEvent.setup()
    renderSheet({ onRename: failingRename() })

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Rename failed')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByText('Rename failed')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Session title')).not.toBeInTheDocument()
  })

  it('disables the title field while a rename is pending', async () => {
    const user = userEvent.setup()
    const deferred = createDeferred()
    renderSheet({ onRename: () => deferred.promise })

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByLabelText('Session title')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    await act(async () => {
      deferred.resolve()
    })
  })

  it('does not dismiss while a rename is pending', async () => {
    const user = userEvent.setup()
    const deferred = createDeferred()
    const onOpenChange = vi.fn()
    renderSheet({ onOpenChange, onRename: () => deferred.promise })

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => {
      deferred.resolve()
    })
  })

  it('resets to view mode and clears the error when reopened', async () => {
    const user = userEvent.setup()

    function Host() {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setOpen((current) => !current)}>
            toggle
          </button>
          <SessionDetailsSheet
            {...baseProps}
            open={open}
            onOpenChange={setOpen}
            onRename={failingRename()}
          />
        </>
      )
    }

    render(<Host />)

    await user.click(screen.getByRole('button', { name: 'Rename' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Rename failed')).toBeInTheDocument()

    fireEvent.click(screen.getByText('toggle'))
    fireEvent.click(screen.getByText('toggle'))

    expect(screen.queryByLabelText('Session title')).not.toBeInTheDocument()
    expect(screen.queryByText('Rename failed')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument()
  })

  it('renders as a bottom sheet on mobile', () => {
    installWindowSize(500, 800)
    render(<SessionDetailsSheet {...baseProps} branch="feat/header" />)

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Session details')
    expect(screen.getByText('feat/header')).toBeInTheDocument()
  })

  it('shows the session action grid including Pin on desktop when actions are provided', () => {
    const actions = makeActions()
    renderSheet({ actions, remote: true, serverName: 'Mac Studio' })

    fireEvent.click(screen.getByRole('button', { name: 'Pin' }))

    expect(actions.lifecycle.togglePin).toHaveBeenCalledTimes(1)
  })
})

const phoneSession = makeSession({
  id: 'ses_phone',
  title: 'Fix the header',
  location: { directory: '/workspace/oc-manager' },
  cost: 0.1,
})

function makeActions(): SessionActions {
  return {
    rename: vi.fn(),
    autoRename: vi.fn(() => Promise.resolve()),
    compact: vi.fn(),
    fork: vi.fn(),
    exportMarkdown: vi.fn(),
    exportJson: vi.fn(() => Promise.resolve()),
    share: vi.fn(() => Promise.resolve()),
    openMedia: vi.fn(),
    openInfo: vi.fn(),
    lifecycle: {
      canPin: true,
      isPinned: false,
      togglePin: vi.fn(),
      isUnread: false,
      toggleUnread: vi.fn(),
      isMuted: false,
      toggleMuted: vi.fn(),
      isHidden: false,
      toggleHidden: vi.fn(),
      isArchived: false,
      toggleArchived: vi.fn(() => Promise.resolve()),
      copyId: vi.fn(() => Promise.resolve()),
      remove: vi.fn(() => Promise.resolve()),
    },
  }
}

interface PhoneSheetOptions {
  sandboxAvailable?: boolean
  mode?: 'ask' | 'auto'
}

function sandboxState(available: boolean): SessionSandboxState {
  return {
    sessionId: phoneSession.id,
    rootSessionId: phoneSession.id,
    sandboxed: false,
    source: 'default',
    resources: null,
    effectiveResources: { cpus: 2, memoryMib: 2048 },
    lockedReason: null,
    available,
  }
}

function phoneRoutes(options: PhoneSheetOptions = {}): FetchRoute[] {
  let currentMode = options.mode ?? 'ask'
  let writes = 0
  const permissionState = () => ({
    sessionId: phoneSession.id,
    rootSessionId: phoneSession.id,
    mode: currentMode,
    lockedReason: null,
  })
  return [
    ...appRoutes({ sessionDetails: [phoneSession] }),
    { method: 'GET', path: '/api/opencode/api/agent', respond: () => ({ json: { data: [] } }) },
    { method: 'GET', path: '/api/opencode/api/provider', respond: () => ({ json: { data: [] } }) },
    { method: 'GET', path: '/api/opencode/api/model', respond: () => ({ json: { data: [] } }) },
    { method: 'GET', path: '/api/opencode/api/config', respond: () => ({ json: {} }) },
    { method: 'GET', path: '/api/providers/model-state', respond: () => ({ json: {} }) },
    {
      method: 'GET',
      path: '/api/session-permission-modes/:sessionId',
      respond: () => ({ json: permissionState() }),
    },
    {
      method: 'PUT',
      path: '/api/session-permission-modes/:sessionId',
      respond: () => {
        writes += 1
        currentMode = writes % 2 === 1 ? 'auto' : 'ask'
        return { json: permissionState() }
      },
    },
    {
      method: 'GET',
      path: '/api/session-sandbox/:sessionId',
      respond: () => ({ json: sandboxState(options.sandboxAvailable ?? true) }),
    },
  ]
}

function renderPhoneSheet(
  overrides: Partial<SessionDetailsSheetProps> = {},
  options: PhoneSheetOptions = {},
) {
  installWindowSize(500, 800)
  return renderWithProviders(
    <SessionDetailsSheet
      {...baseProps}
      title="Fix the header"
      project="oc-manager"
      directory="/workspace/oc-manager"
      branch="feat/header"
      sessionId="ses_phone"
      actions={makeActions()}
      isChild={false}
      {...overrides}
    />,
    {
      route: '/repos/1/sessions/ses_phone',
      events: true,
      tts: true,
      fetchRoutes: phoneRoutes(options),
    },
  )
}

describe('SessionDetailsSheet phone details', () => {
  it('closes the sheet and opens the composer model picker from the model row', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const onOpenModelPicker = vi.fn()
    renderPhoneSheet({ onOpenChange, onOpenModelPicker })

    await user.click(await screen.findByRole('button', { name: 'Model' }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onOpenModelPicker).toHaveBeenCalledTimes(1)
  })

  it('closes the sheet and opens the session usage summary from the cost row', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const onOpenUsage = vi.fn()
    renderPhoneSheet({ onOpenChange, onOpenUsage })

    await user.click(await screen.findByRole('button', { name: 'Session usage, cost $0.10' }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onOpenUsage).toHaveBeenCalledTimes(1)
  })

  it('toggles the permission mode between ask and auto for a root session', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderPhoneSheet()

    const modeSwitch = await screen.findByRole('switch', { name: 'Permission mode' })
    expect(modeSwitch).not.toBeChecked()

    await user.click(modeSwitch)
    await waitFor(() => expect(modeSwitch).toBeChecked())
    await waitFor(() => expect(modeSwitch).not.toBeDisabled())
    expect(fetchFake.lastRequest('PUT', '/api/session-permission-modes/:sessionId')?.body).toMatchObject({
      mode: 'auto',
    })

    await user.click(modeSwitch)
    await waitFor(() => expect(modeSwitch).not.toBeChecked())
    expect(fetchFake.lastRequest('PUT', '/api/session-permission-modes/:sessionId')?.body).toMatchObject({
      mode: 'ask',
    })
  })

  it('hides the permission mode row for a child session', async () => {
    renderPhoneSheet({ isChild: true })

    await screen.findByRole('button', { name: 'Model' })
    expect(screen.queryByRole('switch', { name: 'Permission mode' })).not.toBeInTheDocument()
  })

  it('hides the sandbox row when sandboxing is unavailable', async () => {
    renderPhoneSheet({}, { sandboxAvailable: false })

    await screen.findByRole('button', { name: 'Model' })
    expect(screen.queryByText('Sandbox')).not.toBeInTheDocument()
  })

  it('shows the sandbox row when sandboxing is available on the local server', async () => {
    renderPhoneSheet({}, { sandboxAvailable: true })

    expect(await screen.findByText('Sandbox')).toBeInTheDocument()
  })
})
