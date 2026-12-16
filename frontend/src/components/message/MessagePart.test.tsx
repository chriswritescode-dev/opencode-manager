import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen, fireEvent, within } from '@testing-library/react'
import type { JsonObject } from '@opencode-manager/shared/utils'
import type { UserPreferences } from '@/api/types/settings'
import { MessagePart } from './MessagePart'
import { getFileApiUrl } from '@/api/files'
import { createTestQueryClient, renderWithProviders } from '@/test/render'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { applySessionEvent, emptySessionTranscript } from '@/lib/session-projection'
import { promptSequence } from '@/test/fixtures/session-projection'
import type {
  SessionMessageAssistantReasoning,
  SessionMessageAssistantText,
  SessionMessageAssistantTool,
} from '@opencode-manager/shared/opencode'

let preferencesFixture: Partial<UserPreferences> = {}

const setupSettings = (preferences: Partial<UserPreferences>) => {
  preferencesFixture = preferences
}

const renderPart = (ui: React.ReactElement, options: { serverId?: string } = {}) => {
  const preferences = makeUserPreferences(preferencesFixture)
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(['settings', 'default'], makeSettingsResponse({ preferences }))
  return renderWithProviders(ui, {
    auth: false,
    theme: false,
    toaster: false,
    queryClient,
    fetchRoutes: [
      { method: 'GET', path: '/api/settings', respond: () => ({ json: makeSettingsResponse({ preferences }) }) },
    ],
    ...options,
  })
}

const expandResponse = () => {
  fireEvent.click(screen.getByRole('button', { name: /Response/ }))
}

const textPart = (text: string): SessionMessageAssistantText => ({ type: 'text', text })

const reasoningPart = (text: string): SessionMessageAssistantReasoning => ({ type: 'reasoning', text })

const toolPart = (
  name: string,
  state: SessionMessageAssistantTool['state'],
  time: SessionMessageAssistantTool['time'] = { created: Date.now() },
): SessionMessageAssistantTool => ({
  type: 'tool',
  id: `tool_${name}`,
  name,
  state,
  time,
})

const completedShell = (
  input: JsonObject,
  content: string,
  metadata: JsonObject = {},
): SessionMessageAssistantTool =>
  toolPart('shell', {
    status: 'completed',
    input,
    content: [{ type: 'text', text: content }],
    metadata,
  })

describe('MessagePart', () => {
  beforeEach(() => {
    setupSettings({
      simpleChatMode: false,
      showReasoning: false,
      expandToolCalls: false,
      expandDiffs: true,
    })
  })

  it('renders a text part collapsed by default and expands on click', () => {
    renderPart(<MessagePart part={textPart('Hello, this is a text message')} />)

    expect(screen.getByRole('button', { name: /Response/ })).toBeInTheDocument()
    expect(screen.queryByText('Hello, this is a text message')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Response/ }))

    expect(screen.getByText('Hello, this is a text message')).toBeInTheDocument()
  })

  it('opens local markdown links in a text part through onFileClick and external links in a new tab', () => {
    const onFileClick = vi.fn()
    renderPart(
      <MessagePart
        part={textPart('[recap](recaps/daily-overview.html)\n\n[site](https://example.com)')}
        onFileClick={onFileClick}
      />,
    )

    expandResponse()

    fireEvent.click(screen.getByRole('link', { name: 'recap' }))
    expect(onFileClick).toHaveBeenCalledWith('recaps/daily-overview.html')

    const external = screen.getByRole('link', { name: 'site' })
    expect(external).toHaveAttribute('target', '_blank')
    expect(external).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('strips unsafe raw HTML from a text part and keeps safe HTML', () => {
    const { container } = renderPart(
      <MessagePart
        part={textPart(
          'Reply\n\n<iframe srcdoc="&lt;script&gt;parent.document.documentElement.dataset.chatProbe = 1&lt;/script&gt;"></iframe>\n\n<details><summary>Notes</summary>Body</details>',
        )}
      />,
    )

    expandResponse()

    expect(container.querySelector('iframe')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(document.documentElement.dataset.chatProbe).toBeUndefined()
    expect(container.querySelector('details summary')?.textContent).toBe('Notes')
  })

  it('renders null for an empty text part', () => {
    const { container } = renderPart(<MessagePart part={textPart('   ')} />)

    expect(container.firstChild).toBeNull()
  })

  describe('markdown images', () => {
    it('loads a relative image through the raw file API resolved against the directory', () => {
      renderPart(
        <MessagePart part={textPart('![shot](docs/shot.png)')} directory="/workspace/repos/app" />,
      )

      expandResponse()

      expect(screen.getByAltText('shot')).toHaveAttribute(
        'src',
        getFileApiUrl('/workspace/repos/app/docs/shot.png', { params: { raw: true } }),
      )
    })

    it('loads an absolute image through the raw file API without a directory', () => {
      renderPart(<MessagePart part={textPart('![a](/workspace/x/a.png)')} />)

      expandResponse()

      expect(screen.getByAltText('a')).toHaveAttribute(
        'src',
        getFileApiUrl('/workspace/x/a.png', { params: { raw: true } }),
      )
    })

    it('keeps data image sources from markdown and raw HTML', () => {
      renderPart(
        <MessagePart
          part={textPart('![d](data:image/png;base64,aGVsbG8=)\n\n<img src="data:image/png;base64,aGVsbG8=" alt="raw">')}
        />,
      )

      expandResponse()

      expect(screen.getByAltText('d')).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=')
      expect(screen.getByAltText('raw')).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=')
    })

    it('keeps an external image source', () => {
      renderPart(<MessagePart part={textPart('![h](https://example.com/a.png)')} />)

      expandResponse()

      expect(screen.getByAltText('h')).toHaveAttribute('src', 'https://example.com/a.png')
    })

    it('does not render a non-image data source', () => {
      const { container } = renderPart(
        <MessagePart part={textPart('![x](data:text/html,hello)')} />,
      )

      expandResponse()

      expect(container.querySelector('img')).toBeNull()
    })

    it('renders a linked image without a nested expand button', () => {
      renderPart(
        <MessagePart part={textPart('[![logo](https://example.com/a.png)](https://example.com)')} />,
      )

      expandResponse()

      const link = screen.getByRole('link')
      expect(within(link).getByAltText('logo')).toHaveAttribute('src', 'https://example.com/a.png')
      expect(within(link).queryByRole('button')).toBeNull()
    })

    it('renders an expand button for an unlinked image', () => {
      renderPart(<MessagePart part={textPart('![logo](https://example.com/a.png)')} />)

      expandResponse()

      expect(screen.getByRole('button', { name: 'Expand image: logo' })).toBeInTheDocument()
    })
  })

  describe('reasoning', () => {
    it('renders the reasoning collapsed by default', () => {
      setupSettings({
        simpleChatMode: false,
        showReasoning: false,
        expandToolCalls: false,
        expandDiffs: true,
      })

      renderPart(<MessagePart part={reasoningPart('This is the reasoning text')} />)

      expect(screen.getByText('Reasoning')).toBeInTheDocument()
      expect(screen.queryByText('This is the reasoning text')).toBeNull()
    })

    it('expands the reasoning when its header is clicked', () => {
      renderPart(<MessagePart part={reasoningPart('This is the reasoning text')} />)

      fireEvent.click(screen.getByRole('button', { name: /Reasoning/ }))

      expect(screen.getByText('This is the reasoning text')).toBeInTheDocument()
    })

    it('renders the reasoning expanded when showReasoning is true', () => {
      setupSettings({
        simpleChatMode: false,
        showReasoning: true,
        expandToolCalls: false,
        expandDiffs: true,
      })

      renderPart(<MessagePart part={reasoningPart('This is the reasoning text')} />)

      expect(screen.getByText('Reasoning')).toBeInTheDocument()
      expect(screen.getByText('This is the reasoning text')).toBeInTheDocument()
    })

    it('renders null in simpleChatMode even when showReasoning is true', () => {
      setupSettings({
        simpleChatMode: true,
        showReasoning: true,
        expandToolCalls: false,
        expandDiffs: true,
      })

      const { container } = renderPart(<MessagePart part={reasoningPart('This is the reasoning text')} />)

      expect(container.firstChild).toBeNull()
    })
  })

  describe('tool parts', () => {
    it('renders a completed shell tool collapsed by default and expands on click', () => {
      renderPart(<MessagePart part={completedShell({ command: 'git status' }, 'clean tree')} />)

      const preview = screen.getByRole('button', { name: 'Show shell details' })
      expect(screen.getByText('git status')).toBeInTheDocument()

      fireEvent.click(preview)

      expect(screen.getByText('Output:')).toBeInTheDocument()
      expect(document.querySelector('pre')?.textContent).toBe('clean tree')
    })

    it('renders a running shell tool with its command', () => {
      renderPart(
        <MessagePart
          part={toolPart('shell', { status: 'running', input: { command: 'bun test' }, metadata: {} })}
        />,
      )

      expect(screen.getByText('bun test')).toBeInTheDocument()
    })

    it('renders a streaming tool with a preparing state', () => {
      renderPart(<MessagePart part={toolPart('shell', { status: 'streaming', input: '' })} />)

      fireEvent.click(screen.getByRole('button', { name: 'Show shell details' }))

      expect(screen.getByText('Preparing tool call...')).toBeInTheDocument()
    })

    it('renders an error tool with the error message', () => {
      renderPart(
        <MessagePart
          part={toolPart('shell', {
            status: 'error',
            input: { command: 'bun test' },
            error: { type: 'tool.failed', message: 'command exited 1' },
          })}
        />,
      )

      fireEvent.click(screen.getByRole('button', { name: 'Show shell details' }))

      expect(screen.getByText('command exited 1')).toBeInTheDocument()
    })

    it('renders a tool part projected from the shared fixtures', () => {
      const transcript = promptSequence.reduce(applySessionEvent, emptySessionTranscript)
      const assistant = transcript.messages.find((message) => message.type === 'assistant')
      const projected = assistant?.type === 'assistant'
        ? assistant.content.find((part) => part.type === 'tool')
        : undefined

      expect(projected).toBeDefined()

      renderPart(<MessagePart part={projected!} />)

      const preview = screen.getByRole('button', { name: 'Show shell details' })
      expect(screen.getByText('bun test')).toBeInTheDocument()

      fireEvent.click(preview)

      expect(document.querySelector('pre')?.textContent).toBe('12 tests passed')
    })

    it('renders null for a non-subagent tool in simpleChatMode', () => {
      setupSettings({
        simpleChatMode: true,
        showReasoning: false,
        expandToolCalls: false,
        expandDiffs: true,
      })

      const { container } = renderPart(
        <MessagePart part={completedShell({ command: 'git status' }, 'clean tree')} />,
      )

      expect(container.firstChild).toBeNull()
    })
  })
})