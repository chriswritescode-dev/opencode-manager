import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { FilePreview } from './FilePreview'
import type { FileInfo } from '@opencode-manager/shared/types'

const OUTLINE_DARK_OVERRIDE = /(^|\s)dark:bg-input\/30(\s|$)/

function textFile(name: string, mimeType: string): FileInfo {
  return {
    name,
    path: `docker/${name}`,
    isDirectory: false,
    size: 32,
    mimeType,
    content: btoa('# heading\nline two'),
    lastModified: new Date('2026-07-28T09:12:40Z'),
  }
}

describe('FilePreview header buttons', () => {
  it('renders the active line wrap toggle as a primary button without the outline dark override', () => {
    render(<FilePreview file={textFile('Dockerfile', 'text/plain')} />)

    const active = screen.getByTitle('Disable line wrap')
    expect(active).toHaveClass('bg-primary', 'text-primary-foreground')
    expect(active.className).not.toMatch(OUTLINE_DARK_OVERRIDE)

    fireEvent.click(active)

    const inactive = screen.getByTitle('Enable line wrap')
    expect(inactive).not.toHaveClass('bg-primary')
    expect(inactive.className).toMatch(OUTLINE_DARK_OVERRIDE)
  })

  it('renders the active markdown preview toggle as a primary button without the outline dark override', () => {
    render(<FilePreview file={textFile('README.md', 'text/markdown')} />)

    const active = screen.getByTitle('Show raw markdown')
    expect(active).toHaveClass('bg-primary', 'text-primary-foreground')
    expect(active.className).not.toMatch(OUTLINE_DARK_OVERRIDE)
  })

  it('renders HTML files in a sandboxed iframe with a raw toggle', () => {
    render(<FilePreview file={textFile('report.html', 'text/html')} />)

    const frame = screen.getByTitle('report.html')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    expect(frame.getAttribute('src')).toContain('raw=true')
    expect(screen.getByTitle('Open HTML in new tab')).toHaveAttribute('target', '_blank')

    fireEvent.click(screen.getByTitle('Show raw HTML'))

    expect(screen.queryByTitle('report.html')).not.toBeInTheDocument()
    expect(screen.getByText('# heading')).toBeInTheDocument()
  })

  it('enters fullscreen from the header toggle and exits with the small close button', () => {
    render(<FilePreview file={textFile('Dockerfile', 'text/plain')} />)

    expect(screen.queryByTitle('Exit fullscreen')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Enter fullscreen'))

    expect(screen.queryByTitle('Enter fullscreen')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Exit fullscreen'))

    expect(screen.getByTitle('Enter fullscreen')).toBeInTheDocument()
  })

  it('closes a mobile preview from the on-top close button without a fullscreen toggle', () => {
    const onCloseModal = vi.fn()
    render(<FilePreview file={textFile('Dockerfile', 'text/plain')} isMobileModal onCloseModal={onCloseModal} />)

    expect(screen.queryByTitle('Enter fullscreen')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Close preview'))

    expect(onCloseModal).toHaveBeenCalled()
  })

  it('shows an on-top close button for a headerless mobile preview', () => {
    const onCloseModal = vi.fn()
    render(<FilePreview file={textFile('Dockerfile', 'text/plain')} hideHeader onCloseModal={onCloseModal} />)

    fireEvent.click(screen.getByTitle('Close preview'))

    expect(onCloseModal).toHaveBeenCalled()
  })

  it('opens relative markdown links in the file browser and external links in a new tab', () => {
    const onOpenFile = vi.fn()
    const file = {
      ...textFile('index.md', 'text/markdown'),
      content: btoa('- [ ] [report](sub/report.html)\n\n[site](https://example.com)'),
    }
    render(<FilePreview file={file} onOpenFile={onOpenFile} />)

    fireEvent.click(screen.getByRole('link', { name: 'report' }))
    expect(onOpenFile).toHaveBeenCalledWith('docker/sub/report.html')

    const external = screen.getByRole('link', { name: 'site' })
    expect(external).toHaveAttribute('target', '_blank')
    expect(external).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('shows the binary message and no edit action for non-text files', () => {
    render(<FilePreview file={{ ...textFile('blob.bin', 'application/octet-stream'), content: btoa('\u0000\u0001\u0002') }} />)

    expect(screen.getByText('Binary file - download to view content')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit file' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download file' })).toBeInTheDocument()
  })

  it('hides the edit action in read-only mode and renders large text files directly', () => {
    const file = { ...textFile('notes.txt', 'text/plain'), size: 60_000, content: btoa('first line\nsecond line') }
    render(<FilePreview file={file} readOnly />)

    expect(screen.queryByRole('button', { name: 'Edit file' })).not.toBeInTheDocument()
    expect(screen.getByText('first line')).toBeInTheDocument()
    expect(screen.getByText('second line')).toBeInTheDocument()
    expect(screen.queryByText('Virtualized')).not.toBeInTheDocument()
  })

  it('shows the large-file fallback message in read-only mode when content is missing', () => {
    const file = { ...textFile('huge.txt', 'text/plain'), size: 3_000_000, content: undefined }
    render(<FilePreview file={file} readOnly />)

    expect(screen.getByText('File too large to preview inline — download to view content')).toBeInTheDocument()
  })

  it('uses the supplied raw file URL for images and HTML previews', () => {
    const rawFileUrl = 'https://remote.example/raw/docker/photo.png'
    const { unmount } = render(
      <FilePreview file={{ ...textFile('photo.png', 'image/png'), content: undefined }} rawFileUrl={rawFileUrl} readOnly />,
    )
    expect(screen.getByAltText('photo.png')).toHaveAttribute('src', rawFileUrl)
    unmount()

    const htmlUrl = 'https://remote.example/raw/docker/report.html'
    render(<FilePreview file={textFile('report.html', 'text/html')} rawFileUrl={htmlUrl} readOnly />)
    expect(screen.getByTitle('report.html')).toHaveAttribute('src', htmlUrl)
    expect(screen.queryByTitle('Open HTML in new tab')).not.toBeInTheDocument()
  })

  it('renders large read-only text files as a single pre block', () => {
    const content = Array.from({ length: 2_001 }, (_, index) => `line ${index + 1}`).join('\n')
    const file = { ...textFile('large.txt', 'text/plain'), size: content.length, content: btoa(content) }
    render(<FilePreview file={file} readOnly />)

    const preview = screen.getByTestId('large-text-preview')
    expect(preview.tagName).toBe('PRE')
    expect(preview.textContent?.split('\n')).toHaveLength(2_001)
    expect(preview.querySelectorAll('div')).toHaveLength(0)
  })

  it('calls a custom download handler instead of the local file API', () => {
    const onDownload = vi.fn()
    render(<FilePreview file={textFile('Dockerfile', 'text/plain')} readOnly onDownload={onDownload} />)

    fireEvent.click(screen.getByRole('button', { name: 'Download file' }))
    expect(onDownload).toHaveBeenCalledTimes(1)
  })

  it('omits the modified date when lastModified is the epoch', () => {
    render(<FilePreview file={{ ...textFile('remote.txt', 'text/plain'), lastModified: new Date(0) }} readOnly />)

    expect(screen.queryByText(new Date(0).toLocaleString())).not.toBeInTheDocument()
  })

  it('disables markdown task checkboxes in read-only mode', () => {
    const file = { ...textFile('tasks.md', 'text/markdown'), content: btoa('- [ ] first\n- [x] second') }
    render(<FilePreview file={file} readOnly />)

    const [first, second] = screen.getAllByRole('checkbox')
    expect(first).toBeDisabled()
    expect(second).toBeDisabled()
    expect(first).not.toHaveClass('cursor-pointer')
  })

  it('keeps the success and destructive tints on the edit actions in dark mode', () => {
    render(<FilePreview file={textFile('Dockerfile', 'text/plain')} />)

    const editButton = screen.getByTitle('Disable line wrap').nextElementSibling
    if (!(editButton instanceof HTMLElement)) throw new Error('expected the edit button beside the wrap toggle')
    fireEvent.click(editButton)

    const headerButtons = Array.from(screen.getByTitle('Disable line wrap').parentElement?.querySelectorAll('button') ?? [])
    const saveButton = headerButtons.find((button) => button.classList.contains('bg-success/10'))
    const cancelButton = headerButtons.find((button) => button.classList.contains('bg-destructive/10'))

    expect(saveButton).toHaveClass('bg-success/10', 'border-success', 'dark:hover:bg-success/20')
    expect(cancelButton).toHaveClass('bg-destructive/10', 'border-destructive', 'dark:hover:bg-destructive/20')
    expect(saveButton.className).not.toMatch(OUTLINE_DARK_OVERRIDE)
    expect(cancelButton.className).not.toMatch(OUTLINE_DARK_OVERRIDE)
  })
})
