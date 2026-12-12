import type { SessionMessageAssistantTool } from '@opencode-manager/shared/opencode'
import { cn } from '@/lib/utils'
import { InlineImage } from '@/components/ui/inline-image'

type CompletedContentEntry = Extract<SessionMessageAssistantTool['state'], { status: 'completed' }>['content'][number]
type ToolFileEntry = Extract<CompletedContentEntry, { type: 'file' }>

const IMAGE_URI_PREFIXES = ['data:image/', 'https://', 'http://'] as const

function toolFileEntries(part: SessionMessageAssistantTool): ToolFileEntry[] {
  if (part.state.status !== 'completed' && part.state.status !== 'error') return []
  const content: readonly CompletedContentEntry[] = part.state.content ?? []
  return content.filter((entry): entry is ToolFileEntry => entry.type === 'file')
}

function isRenderableToolImage(entry: ToolFileEntry): boolean {
  if (!entry.mime.toLowerCase().startsWith('image/')) return false
  return IMAGE_URI_PREFIXES.some((prefix) => entry.uri.toLowerCase().startsWith(prefix))
}

export function hasToolRenderableImages(part: SessionMessageAssistantTool): boolean {
  return toolFileEntries(part).some(isRenderableToolImage)
}

function fileLabel(entry: ToolFileEntry): string {
  return entry.name || entry.mime
}

export function ToolContentFiles({ part, className, imagesOnly = false }: {
  part: SessionMessageAssistantTool
  className?: string
  imagesOnly?: boolean
}) {
  const entries = toolFileEntries(part)
  const files = imagesOnly ? entries.filter(isRenderableToolImage) : entries
  if (files.length === 0) return null

  return (
    <div className={cn('flex flex-wrap items-start gap-2', className)}>
      {files.map((file, index) => (
        isRenderableToolImage(file) ? (
          <InlineImage key={index} src={file.uri} alt={fileLabel(file)} className="max-h-60" />
        ) : (
          <span
            key={index}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-muted border border-border text-sm text-foreground"
          >
            <span className="font-medium break-all">{fileLabel(file)}</span>
          </span>
        )
      ))}
    </div>
  )
}
