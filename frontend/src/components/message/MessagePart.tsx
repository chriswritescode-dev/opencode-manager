import { memo } from 'react'
import { Brain, ChevronRight } from 'lucide-react'
import type { SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import { TextPart } from './TextPart'
import { ToolCallPart } from './ToolCallPart'
import { ToolContentFiles, hasToolRenderableImages } from './ToolContentFiles'
import { readShowArtifactCall } from '@/lib/artifactTool'
import { useSettings } from '@/hooks/useSettings'
import { cn } from '@/lib/utils'
import { TRANSCRIPT_DETAIL_CLASS } from './transcriptStyles'
import type { ShellNoticeOutcome } from '@/lib/backgroundWork'
import type { WalkthroughSource } from '@opencode-manager/shared/schemas'

type AssistantContentPart = SessionMessageAssistant['content'][number]

interface MessagePartProps {
  part: AssistantContentPart
  messageID?: string
  directory?: string
  repoFullPath?: string
  repoLocalPath?: string
  shellOutcome?: ShellNoticeOutcome
  onFileClick?: (filePath: string, lineNumber?: number) => void
  onChildSessionClick?: (sessionId: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
}

export const MessagePart = memo(function MessagePart({ part, messageID, directory, repoFullPath, repoLocalPath, shellOutcome, onFileClick, onChildSessionClick, onOpenWalkthrough }: MessagePartProps) {
  const { preferences } = useSettings()
  const simpleChatMode = preferences?.simpleChatMode ?? false
  const showReasoning = preferences?.showReasoning ?? false

  switch (part.type) {
    case 'text':
      return <TextPart text={part.text} onFileClick={onFileClick} directory={directory} />
    case 'reasoning':
      if (simpleChatMode) return null
      if (!part.text.trim()) return null
      return (
        <details className="my-1 group" open={showReasoning}>
          <summary className="flex cursor-pointer items-center gap-1.5 py-0.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
            <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90" />
            <Brain className="h-3.5 w-3.5 shrink-0" />
            Reasoning
          </summary>
          <div className={cn(TRANSCRIPT_DETAIL_CLASS, 'ml-5 text-sm text-muted-foreground whitespace-pre-wrap')}>
            {part.text}
          </div>
        </details>
      )
    case 'tool':
      if (simpleChatMode && part.name !== 'subagent' && !readShowArtifactCall(part)) {
        return hasToolRenderableImages(part) ? <ToolContentFiles part={part} imagesOnly className="my-1" /> : null
      }
      return (
        <ToolCallPart
          part={part}
          messageID={messageID}
          directory={directory}
          repoFullPath={repoFullPath}
          repoLocalPath={repoLocalPath}
          shellOutcome={shellOutcome}
          onFileClick={onFileClick}
          onChildSessionClick={onChildSessionClick}
          onOpenWalkthrough={onOpenWalkthrough}
        />
      )
    default:
      return null
  }
})
