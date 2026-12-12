import { beforeAll, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { OpenCodeServer, OpenCodeServerTestResult } from '@opencode-manager/shared/schemas'
import { OpenCodeServerDialog, type OpenCodeServerFormValues } from './OpenCodeServerDialog'

const testResult: OpenCodeServerTestResult = {
  ok: true,
  version: '2.0.15',
  versionSupported: true,
  error: null,
}

const nativePairingLink = 'https://abc.def.opentunnel.xyz/auth/connect/AbC_12-x'

const savedServer: OpenCodeServer = {
  id: 'srv_1',
  name: 'Office',
  baseUrl: 'https://office.example.com',
  username: 'opencode',
  enabled: true,
  hasPassword: true,
  createdAt: 1,
  updatedAt: 2,
}

const originChangeWarning = 'Changing the server address requires re-entering the password or pairing again.'

function renderDialog(options: {
  server?: OpenCodeServer | null
  onSubmit?: (values: OpenCodeServerFormValues) => Promise<void>
} = {}) {
  const onSubmit = vi.fn(options.onSubmit ?? (async () => {}))
  const onTest = vi.fn(async () => testResult)
  const onOpenChange = vi.fn()
  render(
    <OpenCodeServerDialog
      open
      onOpenChange={onOpenChange}
      server={options.server}
      onSubmit={onSubmit}
      onTest={onTest}
    />,
  )
  return { onSubmit, onTest, onOpenChange }
}

describe('OpenCodeServerDialog', () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.setPointerCapture ??= () => {}
    Element.prototype.releasePointerCapture ??= () => {}
    Element.prototype.scrollIntoView ??= () => {}
  })

  it('accepts a native pairing link and sends its connect code on save', async () => {
    const user = userEvent.setup()
    const { onSubmit } = renderDialog()

    await user.type(screen.getByLabelText('Pairing link'), nativePairingLink)
    await user.click(screen.getByRole('button', { name: 'Use link' }))

    expect(screen.getByText('Pairing with abc.def.opentunnel.xyz')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('abc.def.opentunnel.xyz')
    expect(screen.getByLabelText('URL')).toHaveValue('https://abc.def.opentunnel.xyz')
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
    expect(screen.getByText(/keep this Manager signed in automatically/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add server' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: 'abc.def.opentunnel.xyz',
      baseUrl: 'https://abc.def.opentunnel.xyz',
      password: '',
      pairing: { connectCode: 'AbC_12-x' },
    })
  })

  it('shows the pairing section when editing an existing server', () => {
    renderDialog({ server: savedServer })

    expect(screen.getByText('Re-pair from QR code')).toBeInTheDocument()
    expect(screen.getByLabelText('Pairing link')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Scan QR' })).toBeInTheDocument()
  })

  it('re-pairs an existing server, preserves its name, and submits multi-URL pairing', async () => {
    const user = userEvent.setup()
    const { onSubmit } = renderDialog({ server: savedServer })
    const payload = JSON.stringify({
      code: 'AbC_12-x',
      urls: ['https://relay.one.example:8443/prefix', 'https://relay.two.example'],
    })

    await user.clear(screen.getByLabelText('URL'))
    await user.type(screen.getByLabelText('URL'), 'https://relocated.example.com')
    expect(screen.getByText(originChangeWarning)).toBeInTheDocument()

    await user.click(screen.getByLabelText('Pairing link'))
    await user.paste(payload)
    await user.click(screen.getByRole('button', { name: 'Use link' }))

    expect(screen.getByLabelText('Name')).toHaveValue('Office')
    expect(screen.getByLabelText('URL')).toHaveValue('https://relay.one.example:8443/prefix')
    expect(screen.queryByText(originChangeWarning)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toHaveValue('opencode')
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: 'Office',
      baseUrl: 'https://relay.one.example:8443/prefix',
      username: 'opencode',
      password: '',
      clearPassword: false,
      pairing: {
        connectCode: 'AbC_12-x',
        candidateUrls: ['https://relay.one.example:8443/prefix', 'https://relay.two.example'],
      },
    })
  })

  it('allows a custom username to be paired and submits it with the pairing', async () => {
    const user = userEvent.setup()
    const { onSubmit } = renderDialog()

    await user.clear(screen.getByLabelText('Username'))
    await user.type(screen.getByLabelText('Username'), 'alice')
    await user.type(screen.getByLabelText('Pairing link'), nativePairingLink)
    await user.click(screen.getByRole('button', { name: 'Use link' }))

    expect(screen.getByLabelText('Username')).toHaveValue('alice')

    await user.click(screen.getByRole('button', { name: 'Add server' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: 'abc.def.opentunnel.xyz',
      baseUrl: 'https://abc.def.opentunnel.xyz',
      username: 'alice',
      password: '',
      pairing: { connectCode: 'AbC_12-x' },
    })
  })

  it('restores pre-pairing form values when clearing a pairing link', async () => {
    const user = userEvent.setup()
    renderDialog({ server: { ...savedServer, username: 'alice', baseUrl: 'https://office.example.com' } })

    await user.type(screen.getByLabelText('Password'), 'server-password')
    await user.click(screen.getByLabelText('Clear stored password'))

    await user.type(screen.getByLabelText('Pairing link'), nativePairingLink)
    await user.click(screen.getByRole('button', { name: 'Use link' }))

    expect(screen.getByLabelText('URL')).toHaveValue('https://abc.def.opentunnel.xyz')
    expect(screen.getByText('Pairing with abc.def.opentunnel.xyz')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Clear' }))

    expect(screen.getByLabelText('Name')).toHaveValue('Office')
    expect(screen.getByLabelText('URL')).toHaveValue('https://office.example.com')
    expect(screen.getByLabelText('Username')).toHaveValue('alice')
    expect(screen.getByLabelText('Password')).toHaveValue('server-password')
    expect(screen.getByLabelText('Clear stored password')).toBeChecked()
  })

  it('rejects an invalid pairing link with an inline error', async () => {
    const user = userEvent.setup()
    renderDialog()

    await user.type(screen.getByLabelText('Pairing link'), 'not-a-pairing-link')
    await user.click(screen.getByRole('button', { name: 'Use link' }))

    expect(screen.getByRole('alert')).toHaveTextContent(
      'That is not a valid OpenCode pairing link. Run `opencode pair --remote` on the server and paste the link it prints.',
    )
    expect(screen.queryByText(/Pairing with/)).not.toBeInTheDocument()
  })

  it('sends clearPassword when the stored password is explicitly cleared', async () => {
    const user = userEvent.setup()
    const { onSubmit } = renderDialog({ server: savedServer })

    expect(screen.getByLabelText('Password')).toHaveValue('')

    await user.click(screen.getByLabelText('Clear stored password'))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      name: 'Office',
      baseUrl: 'https://office.example.com',
      clearPassword: true,
      pairing: null,
    })
  })

  it('shows the connection test result from the parent', async () => {
    const user = userEvent.setup()
    const { onTest } = renderDialog({ server: savedServer })

    await user.click(screen.getByRole('button', { name: 'Test connection' }))

    await waitFor(() => expect(onTest).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('Connected — OpenCode 2.0.15')).toBeInTheDocument()
    expect(screen.getByText('Supported')).toBeInTheDocument()
  })

  it('warns that changing the server origin requires credentials', async () => {
    const user = userEvent.setup()
    renderDialog({ server: savedServer })

    expect(screen.queryByText(originChangeWarning)).not.toBeInTheDocument()

    await user.clear(screen.getByLabelText('URL'))
    await user.type(screen.getByLabelText('URL'), 'https://relocated.example.com')

    expect(screen.getByText(originChangeWarning)).toBeInTheDocument()
  })

  it('does not warn for a same-origin address change', async () => {
    const user = userEvent.setup()
    renderDialog({ server: savedServer })

    await user.clear(screen.getByLabelText('URL'))
    await user.type(screen.getByLabelText('URL'), 'https://office.example.com/api')

    expect(screen.queryByText(originChangeWarning)).not.toBeInTheDocument()
  })

  it('does not warn once a password is entered for the new origin', async () => {
    const user = userEvent.setup()
    renderDialog({ server: savedServer })

    await user.clear(screen.getByLabelText('URL'))
    await user.type(screen.getByLabelText('URL'), 'https://relocated.example.com')
    await user.type(screen.getByLabelText('Password'), 'new-password')

    expect(screen.queryByText(originChangeWarning)).not.toBeInTheDocument()
  })

  it('warns about unencrypted credentials only for public HTTP origins', async () => {
    const user = userEvent.setup()
    const transportWarning = 'This URL is not HTTPS, so credentials travel unencrypted'
    renderDialog()

    const urlInput = screen.getByLabelText('URL')

    await user.type(urlInput, 'http://203.0.113.5:4096')
    expect(screen.getByText(new RegExp(transportWarning))).toBeInTheDocument()

    await user.clear(urlInput)
    await user.type(urlInput, 'http://192.168.1.20:4096')
    expect(screen.queryByText(new RegExp(transportWarning))).not.toBeInTheDocument()

    await user.clear(urlInput)
    await user.type(urlInput, 'http://100.101.102.103:4096')
    expect(screen.queryByText(new RegExp(transportWarning))).not.toBeInTheDocument()

    await user.clear(urlInput)
    await user.type(urlInput, 'https://studio.example.com')
    expect(screen.queryByText(new RegExp(transportWarning))).not.toBeInTheDocument()
  })

  it('does not warn about an origin change when no password is stored', async () => {
    const user = userEvent.setup()
    renderDialog({ server: { ...savedServer, hasPassword: false } })

    await user.clear(screen.getByLabelText('URL'))
    await user.type(screen.getByLabelText('URL'), 'https://relocated.example.com')

    expect(screen.queryByText(originChangeWarning)).not.toBeInTheDocument()
  })
})
