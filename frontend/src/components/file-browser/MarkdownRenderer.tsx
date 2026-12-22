import { memo, useMemo, useCallback } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { markdownComponents } from './MarkdownComponents'
import { markdownRehypePlugins, markdownUrlTransform } from '@/lib/markdownRehypePlugins'
import { MarkdownLink } from '@/components/ui/markdown-link'
import { MarkdownImage } from '@/components/ui/markdown-image'
import { resolvePathFromFile } from '@/lib/markdownLinks'
import type { Components } from 'react-markdown'

interface MarkdownRendererProps {
  content: string
  className?: string
  onContentChange?: (newContent: string) => void
  filePath?: string
  onOpenFile?: (path: string) => void
  resolveImageUrl?: (path: string) => string | null
}

interface TaskItem {
  lineIndex: number
  checked: boolean
}

function parseTaskItems(content: string): TaskItem[] {
  const items: TaskItem[] = []
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*[-*+]\s+)\[([ xX])\]/i)
    if (match) {
      items.push({ lineIndex: i, checked: match[2].toLowerCase() === 'x' })
    }
  }
  return items
}

export const MarkdownRenderer = memo(function MarkdownRenderer({ content, className = '', onContentChange, filePath, onOpenFile, resolveImageUrl }: MarkdownRendererProps) {
  const taskItems = useMemo(() => parseTaskItems(content), [content])

  const handleToggle = useCallback((taskItem: TaskItem) => {
    if (!onContentChange) return
    const lines = content.split('\n')
    const line = lines[taskItem.lineIndex]
    const newLine = line.replace(
      /^(\s*[-*+]\s+)\[([ xX])\]/i,
      (_, prefix: string, checked: string) => `${prefix}[${checked.toLowerCase() === 'x' ? ' ' : 'x'}]`,
    )
    if (newLine !== line) {
      lines[taskItem.lineIndex] = newLine
      onContentChange(lines.join('\n'))
    }
  }, [content, onContentChange])

  const handleInputToggle = useCallback((input: HTMLInputElement) => {
    const inputs = Array.from(input.closest('.prose')?.querySelectorAll('input[type="checkbox"]') ?? [])
    const taskItem = taskItems[inputs.indexOf(input)]
    if (taskItem) {
      handleToggle(taskItem)
    }
  }, [handleToggle, taskItems])

  const handleOpenLocalPath = useMemo(() => {
    if (!filePath || !onOpenFile) return undefined
    return (linkPath: string) => {
      const resolvedPath = resolvePathFromFile(filePath, linkPath)
      if (resolvedPath) onOpenFile(resolvedPath)
    }
  }, [filePath, onOpenFile])

  const resolveLocalPath = useMemo(
    () => (filePath ? (path: string) => resolvePathFromFile(filePath, path) : undefined),
    [filePath],
  )

  const resolveImageSrc = useMemo(() => {
    if (!resolveImageUrl) return undefined
    return (linkPath: string) => {
      const resolvedPath = filePath ? resolvePathFromFile(filePath, linkPath) : linkPath
      if (!resolvedPath) return null
      return resolveImageUrl(resolvedPath)
    }
  }, [filePath, resolveImageUrl])

  const components: Components = {
    ...markdownComponents,
    input(props) {
      const { type, checked, disabled, ...rest } = props
      const inputProps = { ...rest }
      delete inputProps.node

      if (type === 'checkbox') {
        if (!onContentChange) {
          return (
            <input
              type="checkbox"
              checked={Boolean(checked)}
              disabled
              className="accent-primary"
              {...inputProps}
            />
          )
        }
        return (
          <input
            type="checkbox"
            checked={Boolean(checked)}
            onChange={(event) => handleInputToggle(event.currentTarget)}
            className="cursor-pointer accent-primary"
            {...inputProps}
          />
        )
      }

      return <input type={type} checked={checked} disabled={disabled} {...inputProps} />
    },
    a(props) {
      return <MarkdownLink {...props} onOpenLocalPath={handleOpenLocalPath} />
    },
    img(props) {
      return (
        <MarkdownImage
          {...props}
          resolveLocalPath={resolveImageSrc ? undefined : resolveLocalPath}
          resolveImageUrl={resolveImageSrc}
        />
      )
    },
  }

  return (
    <div className={`pb-[200px] p-4 prose prose-invert prose-enhanced max-w-none text-foreground overflow-hidden break-words leading-snug ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={markdownRehypePlugins}
        urlTransform={markdownUrlTransform}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
