import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MarkdownRenderer } from './MarkdownRenderer'
import { getFileApiUrl } from '@/api/files'

describe('MarkdownRenderer', () => {
  it('toggles a task list item in the source content', () => {
    const onContentChange = vi.fn()
    render(<MarkdownRenderer content={'- [ ] first\n- [x] second'} onContentChange={onContentChange} />)

    const [first, second] = screen.getAllByRole('checkbox')
    expect(first).not.toBeChecked()
    expect(first).toBeEnabled()
    expect(second).toBeChecked()

    fireEvent.click(first!)
    expect(onContentChange).toHaveBeenCalledWith('- [x] first\n- [x] second')
  })

  it('strips unsafe raw HTML from a repository file and keeps safe HTML', () => {
    const { container } = render(
      <MarkdownRenderer
        content={'# Readme\n\n<script>document.documentElement.dataset.fileProbe = 1</script>\n\n<p align="center"><img src="docs/logo.png" alt="Logo"></p>'}
      />,
    )

    expect(container.querySelector('script')).toBeNull()
    expect(document.documentElement.dataset.fileProbe).toBeUndefined()
    expect(screen.getByAltText('Logo')).toHaveAttribute('src', 'docs/logo.png')
  })

  it('loads a relative image through the raw file API resolved against the file path', () => {
    render(<MarkdownRenderer content={'![l](img/logo.png)'} filePath="repo/docs/README.md" />)

    expect(screen.getByAltText('l')).toHaveAttribute(
      'src',
      getFileApiUrl('repo/docs/img/logo.png', { params: { raw: true } }),
    )
  })

  it('resolves relative images with resolveImageUrl instead of the local file API', () => {
    const resolveImageUrl = vi.fn((path: string) => `https://remote.example/raw/${path}`)
    render(
      <MarkdownRenderer
        content={'![logo](img/logo.png)'}
        filePath="repo/docs/README.md"
        resolveImageUrl={resolveImageUrl}
      />,
    )

    expect(resolveImageUrl).toHaveBeenCalledWith('repo/docs/img/logo.png')
    const image = screen.getByAltText('logo')
    expect(image).toHaveAttribute('src', 'https://remote.example/raw/repo/docs/img/logo.png')
    expect(image.getAttribute('src')).not.toBe(getFileApiUrl('repo/docs/img/logo.png', { params: { raw: true } }))
  })

  it('disables task list checkboxes when onContentChange is omitted', () => {
    render(<MarkdownRenderer content={'- [ ] first\n- [x] second'} />)

    const [first, second] = screen.getAllByRole('checkbox')
    expect(first).toBeDisabled()
    expect(second).toBeDisabled()
    expect(first).not.toHaveClass('cursor-pointer')
  })
})
