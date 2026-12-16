import { memo, useCallback, useMemo, useState } from 'react'
import { Pencil, Loader2, Layers } from 'lucide-react'
import { z } from 'zod'
import { assistantText, formatOpenCodeModelRef } from '@opencode-manager/shared/opencode'
import type {
  PromptAgentAttachment,
  PromptFileAttachment,
  PromptSkillAttachment,
  SessionInboxInfo,
  SessionInboxUser,
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageCompaction,
  SessionMessageInfo,
  SessionMessageShell,
} from '@opencode-manager/shared/opencode'
import { MessagePart } from './MessagePart'
import { CollapsiblePart } from './CollapsiblePart'
import { MessageError } from './MessageError'
import { RetryPart } from './RetryPart'
import { StepFileChanges } from './StepFileChanges'
import { UserMessageActionButtons } from './UserMessageActionButtons'
import { EditableUserMessage, ClickableUserMessage } from './EditableUserMessage'
import { useSettings } from '@/hooks/useSettings'
import { CopyButton } from '@/components/ui/copy-button'
import { readJsonString } from '@/components/jsonValue'
import { InlineImage } from '@/components/ui/inline-image'
import { TTSButton } from '@/components/ui/tts-button'
import { backgroundShellID, collectBackgroundParts, type ShellNoticeOutcome } from '@/lib/backgroundWork'
import { readShowArtifactCall } from '@/lib/artifactTool'
import { groupExplorationParts, type AssistantContentItem } from '@/lib/explorationGroups'
import type { WalkthroughSource } from '@opencode-manager/shared/schemas'
import { ExplorationGroup } from './ExplorationGroup'
import { hasToolRenderableImages } from './ToolContentFiles'
import { ShellPreview, ToolDetails, useToolDetailsState } from './ToolDetails'
import { cn, formatDuration } from '@/lib/utils'
import { getAgentStyleVars } from '@/lib/agent-colors'

function getMessageText(message: SessionMessageInfo): string {
  switch (message.type) {
    case 'user':
      return message.text
    case 'assistant':
      return assistantText(message.content).trim()
    case 'synthetic':
    case 'system':
    case 'skill':
      return message.text
    case 'shell':
      return message.command
    default:
      return ''
  }
}

function isSubagentTool(
  part: SessionMessageAssistant['content'][number],
): part is SessionMessageAssistantTool {
  return part.type === 'tool' && part.name === 'subagent'
}

interface ContentGroup {
  header: AssistantContentItem
  children: AssistantContentItem[]
}

function groupAssistantContent(items: AssistantContentItem[]): ContentGroup[] {
  const groups: ContentGroup[] = []
  let current: ContentGroup | null = null

  for (const item of items) {
    if (item.type === 'part' && item.part.type === 'text') {
      current = { header: item, children: [] }
      groups.push(current)
    } else if (current) {
      current.children.push(item)
    } else {
      groups.push({ header: item, children: [] })
    }
  }

  return groups
}

function isArtifactTool(
  part: SessionMessageAssistant['content'][number],
): part is SessionMessageAssistantTool {
  return part.type === 'tool' && readShowArtifactCall(part) !== undefined
}

function hasRenderableContent(
  message: SessionMessageInfo,
  simpleChatMode: boolean,
): boolean {
  switch (message.type) {
    case 'user':
      return message.text.trim().length > 0 || (message.files?.length ?? 0) > 0
    case 'assistant':
      if (!simpleChatMode && (message.snapshot?.files?.length ?? 0) > 0) return true
      return message.content.some((part) => {
        if (part.type === 'text') return part.text.trim().length > 0
        if (part.type === 'reasoning') return !simpleChatMode && part.text.trim().length > 0
        if (part.type === 'tool') {
          return !simpleChatMode || isSubagentTool(part) || isArtifactTool(part) || hasToolRenderableImages(part)
        }
        return false
      })
    case 'synthetic':
    case 'system': {
      const notice = sessionNoticeContent(message)
      return notice.completion !== undefined || notice.text.trim().length > 0
    }
    case 'shell':
    case 'skill':
    case 'compaction':
    case 'agent-switched':
    case 'model-switched':
    case 'location-switched':
      return true
    default:
      return false
  }
}

function isStandaloneSubAgentMessage(message: SessionMessageInfo): boolean {
  if (message.type !== 'assistant') return false
  if (message.error !== undefined || message.retry !== undefined) return false
  return message.content.length > 0 && message.content.every(isSubagentTool)
}

function findLastUserMessageId(messages: SessionMessageInfo[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type === 'user') return message.id
  }
  return undefined
}

function attachmentLabel(attachment: PromptFileAttachment): string {
  if (attachment.name) return attachment.name
  if (attachment.source.type === 'uri') {
    const segments = attachment.source.uri.split('/')
    return segments[segments.length - 1] || attachment.source.uri
  }
  return 'File'
}

interface UserAttachmentsProps {
  files?: PromptFileAttachment[]
  agents?: PromptAgentAttachment[]
  skills?: PromptSkillAttachment[]
}

function UserAttachments({ files: attachedFiles, agents: attachedAgents, skills: attachedSkills }: UserAttachmentsProps) {
  const files = attachedFiles ?? []
  const agents = attachedAgents ?? []
  const skills = attachedSkills ?? []

  if (files.length === 0 && agents.length === 0 && skills.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-1 mt-1">
      {files.map((file, index) =>
        file.mime.startsWith('image/') ? (
          <InlineImage
            key={`file-${index}`}
            src={`data:${file.mime};base64,${file.data}`}
            alt={attachmentLabel(file)}
            className="max-h-40"
          />
        ) : (
          <span
            key={`file-${index}`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-muted border border-border text-sm text-foreground"
          >
            <span className="text-primary">@</span>
            <span className="font-medium">{attachmentLabel(file)}</span>
          </span>
        ),
      )}
      {agents.map((agent, index) => (
        <span
          key={`agent-${index}`}
          className="inline-flex items-center px-2 py-1 rounded bg-primary/10 border border-primary/30 text-xs text-primary"
        >
          agent: {agent.name}
        </span>
      ))}
      {skills.map((skill, index) => (
        <span
          key={`skill-${index}`}
          className="inline-flex items-center px-2 py-1 rounded bg-info/10 border border-info/30 text-xs text-info"
        >
          skill: {skill.name}
        </span>
      ))}
    </div>
  )
}

function MessageDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 my-2 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      <span className="shrink-0">{label}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

type SessionNoticeMessage = Extract<SessionMessageInfo, { type: 'synthetic' | 'system' }>

const shellNoticeOutcomeSchema = z.enum(['completed', 'failed'])

interface SessionNoticeContent {
  text: string
  completion?: {
    heading: string
    state?: string
    childID?: string
  }
}

function noticeMetadataString(message: SessionNoticeMessage, key: string): string | undefined {
  return readJsonString(message.metadata?.[key])
}

function sessionNoticeContent(message: SessionNoticeMessage): SessionNoticeContent {
  const source = noticeMetadataString(message, 'source')
  const text = message.type === 'system'
    ? message.description ?? 'Instructions updated'
    : message.description ?? (source === 'shell' || source === 'subagent' ? '' : message.text)
  if (source !== 'shell' && source !== 'subagent') return { text }

  const state = noticeMetadataString(message, 'state')
  const agent = noticeMetadataString(message, 'agent')
  const actor = source === 'shell' ? 'Shell' : agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : 'Subagent'
  const status = state === 'error' ? 'failed' : state === 'completed' || state === undefined ? 'finished' : state
  return {
    text: source === 'shell' ? text.replace(/\s+/g, ' ').trim() : text,
    completion: {
      heading: `${state === 'completed' ? '↳' : '!'} ${actor} ${status}`,
      state,
      childID: source === 'subagent' ? noticeMetadataString(message, 'childID') : undefined,
    },
  }
}

function SessionNotice({
  message,
  onChildSessionClick,
}: {
  message: SessionNoticeMessage
  onChildSessionClick?: (sessionId: string) => void
}) {
  const { text, completion } = sessionNoticeContent(message)

  if (!completion) {
    return <div className="my-2 px-3 py-1 text-xs text-muted-foreground truncate">◈ {text}</div>
  }

  const tone = completion.state === 'error'
    ? 'text-destructive'
    : completion.state === 'cancelled'
      ? 'text-warning'
      : 'text-info'
  const content = (
    <>
      <span className={tone}>{completion.heading}</span>
      {text && <span className="text-muted-foreground"> · {text}</span>}
    </>
  )
  const childID = completion.childID

  if (childID && onChildSessionClick) {
    return (
      <button
        type="button"
        onClick={() => onChildSessionClick(childID)}
        aria-live="polite"
        className="my-2 block w-full px-3 py-1 text-left text-xs truncate hover:underline"
      >
        {content}
      </button>
    )
  }

  return <div aria-live="polite" className="my-2 px-3 py-1 text-xs truncate">{content}</div>
}

function ShellMessage({ message }: { message: SessionMessageShell }) {
  const [detailsOpen, setDetailsOpen] = useToolDetailsState(false)
  const output = message.output?.output ?? ''
  const statusLabel = message.status === 'running'
    ? 'running'
    : message.exit === undefined
      ? message.status
      : `${message.status} (exit ${message.exit})`

  return (
    <>
      <ShellPreview
        command={message.command}
        output={output}
        onClick={() => setDetailsOpen(!detailsOpen)}
        status={<span className="ml-auto shrink-0 text-xs text-muted-foreground">{statusLabel}</span>}
      />
      {output && (
        <ToolDetails
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          title={`$ ${message.command}`}
        >
          <div className="relative">
            <pre className="bg-accent p-2 rounded text-xs overflow-x-auto whitespace-pre-wrap">{output}</pre>
            <CopyButton content={output} title="Copy output" className="absolute top-1 right-1" iconSize="sm" />
          </div>
        </ToolDetails>
      )}
    </>
  )
}

function CompactionBanner({ message }: { message: SessionMessageCompaction }) {
  if (message.status === 'running') {
    return (
      <div className="flex items-center gap-2 my-2 text-xs text-muted-foreground">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>Compacting session...</span>
      </div>
    )
  }

  if (message.status === 'failed') {
    return (
      <div className="my-2 border-l-2 border-destructive pl-2 text-xs text-destructive">
        ✗ Compaction failed: {message.error.message}
      </div>
    )
  }

  return (
    <>
      <MessageDivider label="Session compacted" />
      {message.summary && (
        <p className="mt-0.5 text-xs text-muted-foreground whitespace-pre-wrap text-center">
          {message.summary}
        </p>
      )}
    </>
  )
}

function QueuedPromptRow({ item }: { item: SessionInboxUser }) {
  return (
    <div className="py-2">
      <div className="border-l-[3px] border-dashed border-muted-foreground bg-muted/60 px-4 py-3 text-muted-foreground">
        <ClickableUserMessage content={item.payload.text} onClick={() => {}} isEditable={false} />
        <UserAttachments
          files={item.payload.files}
          agents={item.payload.agents}
          skills={item.payload.skills}
        />
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span>{new Date(item.time.created).toLocaleTimeString()}</span>
          <span className="font-mono text-2xs font-semibold tracking-wider text-warning">
            {item.delivery === 'queue' ? 'QUEUED' : 'STEERING'}
          </span>
        </div>
      </div>
    </div>
  )
}

interface MessageRowProps {
  message: SessionMessageInfo
  nextAssistantMessageId: string | undefined
  isLastUserMessage: boolean
  isSessionBusy: boolean
  onUndoMessage?: (restoredPrompt: string) => void
  editingUserMessageId: string | null
  handleStartEditUserMessage: (userMessageId: string, assistantMessageId: string) => void
  handleCancelEdit: () => void
  sessionID: string
  directory?: string
  repoFullPath?: string
  repoLocalPath?: string
  onFileClick?: (filePath: string, lineNumber?: number) => void
  onChildSessionClick?: (sessionId: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
  model?: string
  simpleChatMode: boolean
  showReasoning: boolean
  groupToolCalls: boolean
  shellOutcomes: ReadonlyMap<string, ShellNoticeOutcome>
  readOnly: boolean
  siblingSteps?: SessionMessageAssistant[]
}

const MessageRow = memo(function MessageRow({
  message,
  nextAssistantMessageId,
  isLastUserMessage,
  isSessionBusy,
  onUndoMessage,
  editingUserMessageId,
  handleStartEditUserMessage,
  handleCancelEdit,
  sessionID,
  directory,
  repoFullPath,
  repoLocalPath,
  onFileClick,
  onChildSessionClick,
  onOpenWalkthrough,
  model,
  simpleChatMode,
  showReasoning,
  groupToolCalls,
  shellOutcomes,
  readOnly,
  siblingSteps,
}: MessageRowProps) {
  const messageTextContent = getMessageText(message)
  const shellOutcomeFor = (part: SessionMessageAssistant['content'][number]) =>
    part.type === 'tool' ? shellOutcomes.get(backgroundShellID(part) ?? '') : undefined
  const streaming = message.type === 'assistant' && message.time.completed === undefined
  const isEditingThisMessage = editingUserMessageId === message.id
  const canEditUserMessage = !readOnly && isLastUserMessage && !isSessionBusy
  const canUndoUserMessage = !readOnly && isLastUserMessage && !isSessionBusy && onUndoMessage

  if (message.type === 'user') {
    if (!hasRenderableContent(message, simpleChatMode)) return null

    return (
      <div
        className="group py-2"
        data-message-id={message.id}
      >
        <div
          className={cn(
            'border-l-[3px] bg-muted px-4 py-3',
            isEditingThisMessage ? 'border-info' : 'border-primary',
          )}
        >
          <div className="text-foreground">
            {isEditingThisMessage && nextAssistantMessageId ? (
              <EditableUserMessage
                sessionId={sessionID}
                directory={directory}
                content={messageTextContent}
                assistantMessageId={nextAssistantMessageId}
                onCancel={handleCancelEdit}
                model={model}
              />
            ) : simpleChatMode ? (
              <ClickableUserMessage
                content={messageTextContent}
                onClick={() => {}}
                isEditable={false}
              />
            ) : (
              <ClickableUserMessage
                content={messageTextContent}
                onClick={() => handleStartEditUserMessage(message.id, nextAssistantMessageId ?? '')}
                isEditable={false}
              />
            )}
          </div>

          <UserAttachments
            files={message.files}
            agents={message.agents}
            skills={message.skills}
          />

          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{new Date(message.time.created).toLocaleTimeString()}</span>
            {((canEditUserMessage && nextAssistantMessageId) || canUndoUserMessage) ? (
              <span className="flex items-center gap-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                {canEditUserMessage && nextAssistantMessageId && (
                  <button
                    onClick={() => handleStartEditUserMessage(message.id, nextAssistantMessageId)}
                    className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
                    title="Edit message"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}

                {canUndoUserMessage && (
                  <UserMessageActionButtons
                    sessionId={sessionID}
                    directory={directory}
                    userMessageId={message.id}
                    userMessageContent={messageTextContent}
                    onUndo={onUndoMessage}
                  />
                )}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  if (message.type === 'assistant') {
    const hasError = message.error !== undefined
    if (!hasRenderableContent(message, simpleChatMode) && !hasError && !message.retry) {
      return null
    }

    const standaloneSubAgentMessage = isStandaloneSubAgentMessage(message)

    if (standaloneSubAgentMessage) {
      return (
        <div className="flex flex-col group">
          <div className="space-y-1">
            {message.content.filter(isSubagentTool).map((part, partIndex) => (
              <div key={`${message.id}-${part.id}-${partIndex}`}>
                <MessagePart
                  part={part}
                  messageID={message.id}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  shellOutcome={shellOutcomeFor(part)}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              </div>
            ))}
          </div>
        </div>
      )
    }

    const contentItems: AssistantContentItem[] = groupToolCalls && !simpleChatMode
      ? groupExplorationParts(message.content, showReasoning)
      : message.content.map((part) => ({ type: 'part', part }))

    const groupedContent = groupAssistantContent(contentItems)
    const siblingStepItems: AssistantContentItem[] = (siblingSteps ?? []).flatMap((sibling) =>
      groupToolCalls && !simpleChatMode
        ? groupExplorationParts(sibling.content, showReasoning)
        : sibling.content.map((part) => ({ type: 'part', part })),
    )
    const isFree = (message.cost ?? 0) === 0
    const totalTokens = message.tokens
      ? message.tokens.input + message.tokens.output + message.tokens.reasoning + message.tokens.cache.read
      : 0

    return (
      <div
        className="group py-2"
        data-message-id={message.id}
      >
        <div className="space-y-2">
          {groupedContent.map((group, groupIndex) => {
            const isLastGroup = groupIndex === groupedContent.length - 1
            const children = isLastGroup ? [...group.children, ...siblingStepItems] : group.children
            return (
            <div key={`${message.id}-group-${groupIndex}`}>
              {group.header.type === 'exploration' ? (
                <ExplorationGroup
                  parts={group.header.parts}
                  messageID={message.id}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              ) : (
                <MessagePart
                  part={group.header.part}
                  messageID={message.id}
                  directory={directory}
                  repoFullPath={repoFullPath}
                  repoLocalPath={repoLocalPath}
                  shellOutcome={shellOutcomeFor(group.header.part)}
                  onFileClick={onFileClick}
                  onChildSessionClick={onChildSessionClick}
                  onOpenWalkthrough={onOpenWalkthrough}
                />
              )}
              {children.length > 0 && (
                <>
                  {children.map((child, childIndex) => (
                    child.type === 'part' && child.part.type === 'text' ? (
                      <div key={`${message.id}-group-${groupIndex}-text-${childIndex}`} className="mt-2">
                        <MessagePart
                          part={child.part}
                          messageID={message.id}
                          directory={directory}
                          repoFullPath={repoFullPath}
                          repoLocalPath={repoLocalPath}
                          shellOutcome={shellOutcomeFor(child.part)}
                          onFileClick={onFileClick}
                          onChildSessionClick={onChildSessionClick}
                          onOpenWalkthrough={onOpenWalkthrough}
                        />
                      </div>
                    ) : null
                  ))}
                  <CollapsiblePart icon={<Layers className="h-3.5 w-3.5" />} title={`${children.filter((child) => child.type === 'exploration' || (child.type === 'part' && child.part.type !== 'text')).length} steps`}>
                    <div className="space-y-0.5">
                      {children.map((child, childIndex) => (
                        child.type === 'part' && child.part.type === 'text' ? null : (
                          <div key={`${message.id}-group-${groupIndex}-child-${childIndex}`}>
                            {child.type === 'exploration' ? (
                              <ExplorationGroup
                                parts={child.parts}
                                messageID={message.id}
                                directory={directory}
                                repoFullPath={repoFullPath}
                                repoLocalPath={repoLocalPath}
                                onFileClick={onFileClick}
                                onChildSessionClick={onChildSessionClick}
                                onOpenWalkthrough={onOpenWalkthrough}
                              />
                            ) : (
                              <MessagePart
                                part={child.part}
                                messageID={message.id}
                                directory={directory}
                                repoFullPath={repoFullPath}
                                repoLocalPath={repoLocalPath}
                                shellOutcome={shellOutcomeFor(child.part)}
                                onFileClick={onFileClick}
                                onChildSessionClick={onChildSessionClick}
                                onOpenWalkthrough={onOpenWalkthrough}
                              />
                            )}
                          </div>
                        )
                      ))}
                    </div>
                  </CollapsiblePart>
                </>
              )}
            </div>
            )
          })}
          {!simpleChatMode && message.snapshot?.files && (
            <StepFileChanges
              files={message.snapshot.files}
              snapshot={message.snapshot.end}
              onFileClick={onFileClick}
            />
          )}
          {message.retry && <RetryPart retry={message.retry} />}
          {message.error && <MessageError error={message.error} />}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {!simpleChatMode && (
            <>
              <span style={getAgentStyleVars(message.agent)} className="font-medium text-[var(--agent-color)]">
                {message.agent.charAt(0).toUpperCase() + message.agent.slice(1)}
              </span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="text-foreground">{message.model.id}</span>
          {message.time.completed !== undefined ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(message.time.completed - message.time.created)}</span>
            </>
          ) : streaming ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="animate-pulse-subtle text-info">streaming</span>
            </>
          ) : null}
          {!(isFree) && (
            <>
              <span aria-hidden="true">·</span>
              <span>${(message.cost ?? 0).toFixed(4)} • {totalTokens} tokens</span>
            </>
          )}
          <span className="flex items-center gap-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
            <CopyButton content={messageTextContent} title="Copy message" />
            {messageTextContent && <TTSButton messageId={message.id} content={messageTextContent} />}
          </span>
        </div>
      </div>
    )
  }

  if (message.type === 'shell') {
    return <ShellMessage message={message} />
  }

  if (message.type === 'compaction') {
    return <CompactionBanner message={message} />
  }

  if (message.type === 'agent-switched') {
    return <MessageDivider label={`Agent: ${message.agent}`} />
  }

  if (message.type === 'model-switched') {
    return <MessageDivider label={`Model: ${formatOpenCodeModelRef(message.model)}`} />
  }

  if (message.type === 'location-switched') {
    return <MessageDivider label={`Location: ${message.location.directory}`} />
  }

  if (message.type === 'skill') {
    return (
      <div className="my-2 text-xs text-muted-foreground">
        ◈ Skill loaded: <span className="font-medium text-foreground">{message.name}</span>
      </div>
    )
  }

  if (message.type === 'synthetic' || message.type === 'system') {
    return <SessionNotice message={message} onChildSessionClick={onChildSessionClick} />
  }

  return null
})

interface MessageThreadProps {
  sessionID: string
  directory?: string
  repoFullPath?: string
  repoLocalPath?: string
  messages: SessionMessageInfo[]
  pending: SessionInboxInfo[]
  onFileClick?: (filePath: string, lineNumber?: number) => void
  onChildSessionClick?: (sessionId: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
  onUndoMessage?: (restoredPrompt: string) => void
  model?: string
  isSessionBusy?: boolean
  readOnly?: boolean
}

export const MessageThread = memo(function MessageThread({
  sessionID,
  directory,
  repoFullPath,
  repoLocalPath,
  messages,
  pending,
  onFileClick,
  onChildSessionClick,
  onOpenWalkthrough,
  onUndoMessage,
  model,
  isSessionBusy = false,
  readOnly = false,
}: MessageThreadProps) {
  const [editingUserMessageId, setEditingUserMessageId] = useState<string | null>(null)
  const { preferences } = useSettings()
  const simpleChatMode = preferences?.simpleChatMode ?? false
  const showReasoning = preferences?.showReasoning ?? false
  const groupToolCalls = preferences?.groupToolCalls ?? true

  const pendingUserIds = useMemo(
    () => new Set(pending.filter((item) => item.type === 'user').map((item) => item.id)),
    [pending],
  )
  const visibleMessages = useMemo(
    () => (pendingUserIds.size === 0 ? messages : messages.filter((message) => !pendingUserIds.has(message.id))),
    [messages, pendingUserIds],
  )

  const lastUserMessageId = useMemo(() => findLastUserMessageId(visibleMessages), [visibleMessages])

  const shellOutcomesKey = useMemo(
    () => [...collectBackgroundParts(messages).shellNotices].map(([id, outcome]) => `${id}=${outcome}`).join(','),
    [messages],
  )
  const shellOutcomes = useMemo(() => {
    const outcomes = new Map<string, ShellNoticeOutcome>()
    if (!shellOutcomesKey) return outcomes
    for (const entry of shellOutcomesKey.split(',')) {
      const [id, outcome] = entry.split('=')
      const parsedOutcome = shellNoticeOutcomeSchema.safeParse(outcome)
      if (parsedOutcome.success) outcomes.set(id, parsedOutcome.data)
    }
    return outcomes
  }, [shellOutcomesKey])

  const nextAssistantIdByMessageId = useMemo(() => {
    const map = new Map<string, string | undefined>()
    let nextAssistantId: string | undefined
    for (let index = visibleMessages.length - 1; index >= 0; index -= 1) {
      const message = visibleMessages[index]
      map.set(message.id, nextAssistantId)
      if (message.type === 'assistant') {
        nextAssistantId = message.id
      }
    }
    return map
  }, [visibleMessages])

  const handleStartEditUserMessage = useCallback((userMessageId: string) => {
    setEditingUserMessageId(userMessageId)
  }, [])

  const handleCancelEdit = useCallback(() => {
    setEditingUserMessageId(null)
  }, [])

  const siblingStepsByMessageId = useMemo(() => {
    const map = new Map<string, SessionMessageAssistant[]>()
    const groupStarts = new Set<string>()
    let groupStart: SessionMessageAssistant | null = null
    for (const message of visibleMessages) {
      if (message.type === 'assistant') {
        if (groupStart === null) {
          groupStart = message
          groupStarts.add(message.id)
        } else {
          const siblings = map.get(groupStart.id) ?? []
          siblings.push(message)
          map.set(groupStart.id, siblings)
        }
      } else {
        groupStart = null
      }
    }
    return { map, groupStarts }
  }, [visibleMessages])

  if (visibleMessages.length === 0 && pending.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        No messages yet. Start a conversation below.
      </div>
    )
  }

  return (
    <div className="flex flex-col space-y-2 p-2 overflow-x-hidden">
      {visibleMessages.map((message) => {
        if (message.type === 'assistant' && !siblingStepsByMessageId.groupStarts.has(message.id)) {
          return null
        }
        return (
        <MessageRow
          key={message.id}
          message={message}
          nextAssistantMessageId={nextAssistantIdByMessageId.get(message.id)}
          isLastUserMessage={message.id === lastUserMessageId}
          isSessionBusy={isSessionBusy}
          onUndoMessage={onUndoMessage}
          editingUserMessageId={editingUserMessageId}
          handleStartEditUserMessage={handleStartEditUserMessage}
          handleCancelEdit={handleCancelEdit}
          sessionID={sessionID}
          directory={directory}
          repoFullPath={repoFullPath}
          repoLocalPath={repoLocalPath}
          onFileClick={onFileClick}
          onChildSessionClick={onChildSessionClick}
          onOpenWalkthrough={onOpenWalkthrough}
          model={model}
          simpleChatMode={simpleChatMode}
          showReasoning={showReasoning}
          groupToolCalls={groupToolCalls}
          shellOutcomes={shellOutcomes}
          readOnly={readOnly}
          siblingSteps={message.type === 'assistant' ? siblingStepsByMessageId.map.get(message.id) : undefined}
        />
        )
      })}
      {pending.map((item) => (
        item.type === 'user'
          ? <QueuedPromptRow key={item.id} item={item} />
          : null
      ))}
    </div>
  )
})
