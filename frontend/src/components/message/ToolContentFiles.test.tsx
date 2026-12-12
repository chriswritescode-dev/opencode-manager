import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { SessionMessageAssistantTool } from '@opencode-manager/shared/opencode'
import { ToolContentFiles, hasToolRenderableImages } from './ToolContentFiles'

const partWithContent = (
  content: Extract<SessionMessageAssistantTool['state'], { status: 'completed' }>['content'],
): SessionMessageAssistantTool => ({
  type: 'tool',
  id: 'call_files',
  name: 'execute',
  time: { created: 1, ran: 2, completed: 3 },
  state: {
    status: 'completed',
    input: { code: 'await tools.screenshot()' },
    content,
  },
})

const partWithErrorContent = (
  content: Extract<SessionMessageAssistantTool['state'], { status: 'error' }>['content'],
): SessionMessageAssistantTool => ({
  type: 'tool',
  id: 'call_error_files',
  name: 'execute',
  time: { created: 1, ran: 2, completed: 3 },
  state: {
    status: 'error',
    input: { code: 'await tools.screenshot()' },
    error: { type: 'tool.failed', message: 'screenshot failed' },
    content,
  },
})

describe('ToolContentFiles', () => {
  it('renders an image data uri with the file name as alt text', () => {
    render(
      <ToolContentFiles
        part={partWithContent([
          { type: 'file', uri: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', name: 'shot.png' },
        ])}
      />,
    )

    const image = screen.getByAltText('shot.png')
    expect(image).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=')
  })

  it('falls back to the mime type for an unnamed image', () => {
    render(
      <ToolContentFiles
        part={partWithContent([
          { type: 'file', uri: 'https://example.test/shot.png', mime: 'image/png' },
        ])}
      />,
    )

    expect(screen.getByAltText('image/png')).toHaveAttribute('src', 'https://example.test/shot.png')
  })

  it('renders a chip for a non-image file and no image', () => {
    const { container } = render(
      <ToolContentFiles
        part={partWithContent([
          { type: 'file', uri: 'file:///tmp/report.pdf', mime: 'application/pdf', name: 'report.pdf' },
        ])}
      />,
    )

    expect(screen.getByText('report.pdf')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it.each(['javascript:alert(1)', 'file:///tmp/secret.png'])(
    'renders a chip instead of an image for the disallowed uri %s',
    (uri) => {
      const { container } = render(
        <ToolContentFiles
          part={partWithContent([{ type: 'file', uri, mime: 'image/png', name: 'secret.png' }])}
        />,
      )

      expect(screen.getByText('secret.png')).toBeInTheDocument()
      expect(container.querySelector('img')).toBeNull()
    },
  )

  it('renders text-only content as nothing', () => {
    const { container } = render(
      <ToolContentFiles part={partWithContent([{ type: 'text', text: 'no files here' }])} />,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for a non-completed part', () => {
    const part: SessionMessageAssistantTool = {
      type: 'tool',
      id: 'call_running',
      name: 'execute',
      time: { created: 1, ran: 2 },
      state: { status: 'running', input: { code: 'await tools.screenshot()' }, metadata: {} },
    }

    const { container } = render(<ToolContentFiles part={part} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('renders an image carried by an errored part', () => {
    render(
      <ToolContentFiles
        part={partWithErrorContent([
          { type: 'text', text: 'screenshot failed' },
          { type: 'file', uri: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', name: 'shot.png' },
        ])}
      />,
    )

    expect(screen.getByAltText('shot.png')).toHaveAttribute('src', 'data:image/png;base64,aGVsbG8=')
  })

  it('matches the mime type and uri prefix regardless of case', () => {
    render(
      <ToolContentFiles
        part={partWithContent([
          { type: 'file', uri: 'DATA:IMAGE/PNG;base64,aGVsbG8=', mime: 'IMAGE/PNG', name: 'shot.png' },
        ])}
      />,
    )

    expect(screen.getByAltText('shot.png')).toHaveAttribute('src', 'DATA:IMAGE/PNG;base64,aGVsbG8=')
  })

  it('filters out non-image files when imagesOnly is set', () => {
    const { container } = render(
      <ToolContentFiles
        imagesOnly
        part={partWithContent([
          { type: 'file', uri: 'file:///tmp/report.pdf', mime: 'application/pdf', name: 'report.pdf' },
          { type: 'file', uri: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', name: 'shot.png' },
        ])}
      />,
    )

    expect(screen.getByAltText('shot.png')).toBeInTheDocument()
    expect(screen.queryByText('report.pdf')).toBeNull()
    expect(container.querySelectorAll('img')).toHaveLength(1)
  })

  it('renders nothing when imagesOnly is set and no file is an image', () => {
    const { container } = render(
      <ToolContentFiles
        imagesOnly
        part={partWithContent([
          { type: 'file', uri: 'file:///tmp/report.pdf', mime: 'application/pdf', name: 'report.pdf' },
        ])}
      />,
    )

    expect(container).toBeEmptyDOMElement()
  })
})

describe('hasToolRenderableImages', () => {
  it('reports a renderable image in completed and errored content', () => {
    expect(
      hasToolRenderableImages(
        partWithContent([{ type: 'file', uri: 'data:image/png;base64,aGVsbG8=', mime: 'image/png', name: 'shot.png' }]),
      ),
    ).toBe(true)
    expect(
      hasToolRenderableImages(
        partWithErrorContent([{ type: 'file', uri: 'https://example.test/shot.png', mime: 'image/png' }]),
      ),
    ).toBe(true)
  })

  it('reports false for text-only, non-image, and disallowed uri content', () => {
    expect(hasToolRenderableImages(partWithContent([{ type: 'text', text: 'no files here' }]))).toBe(false)
    expect(
      hasToolRenderableImages(
        partWithContent([{ type: 'file', uri: 'file:///tmp/report.pdf', mime: 'application/pdf', name: 'report.pdf' }]),
      ),
    ).toBe(false)
    expect(
      hasToolRenderableImages(
        partWithContent([{ type: 'file', uri: 'file:///tmp/secret.png', mime: 'image/png', name: 'secret.png' }]),
      ),
    ).toBe(false)
  })

  it('reports false while the tool call is still running', () => {
    expect(
      hasToolRenderableImages({
        type: 'tool',
        id: 'call_running',
        name: 'execute',
        time: { created: 1, ran: 2 },
        state: { status: 'running', input: { code: 'await tools.screenshot()' }, metadata: {} },
      }),
    ).toBe(false)
  })
})
