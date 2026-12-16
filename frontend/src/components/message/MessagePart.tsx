import { memo } from 'react'
import { Brain, MessageSquare } from 'lucide-react'
import type { SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import { CollapsiblePart } from './CollapsiblePart'
import { TextPart } from './TextPart'
import { ToolCallPart } from './ToolCallPart'
import { ToolContentFiles, hasToolRenderableImages } from './ToolContentFiles'
import { readShowArtifactCall } from '@/lib/artifactTool'
import { useSettings } from '@/hooks/useSettings'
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
      if (!part.text.trim()) return null
      return (
        <CollapsiblePart icon={<MessageSquare className="h-3.5 w-3.5" />} title="Response" defaultOpen>
          <TextPart text={part.text} onFileClick={onFileClick} directory={directory} />
        </CollapsiblePart>
      )
    case 'reasoning':
      if (simpleChatMode) return null
      if (!part.text.trim()) return null
      return (
        <CollapsiblePart icon={<Brain className="h-3.5 w-3.5" />} title="Reasoning" defaultOpen={showReasoning}>
          <span className="whitespace-pre-wrap">{part.text}</span>
        </CollapsiblePart>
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
