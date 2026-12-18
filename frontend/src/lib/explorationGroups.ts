import type { SessionMessageAssistant, SessionMessageAssistantTool, SessionMessageInfo } from '@opencode-manager/shared/opencode'
import type { TranscriptVerbosity } from '@opencode-manager/shared/schemas'
import { hasToolRenderableImages } from '@/components/message/ToolContentFiles'

type AssistantContentPart = SessionMessageAssistant['content'][number]

export type ActivityMember =
  | { type: 'tool'; messageID: string; part: SessionMessageAssistantTool }
  | { type: 'reasoning'; messageID: string; part: Extract<AssistantContentPart, { type: 'reasoning' }> }
  | { type: 'files'; messageID: string; files: string[]; snapshot?: string }

export type TranscriptItem =
  | { type: 'part'; key: string; messageID: string; part: AssistantContentPart }
  | { type: 'exploration'; key: string; members: Array<Extract<ActivityMember, { type: 'tool' }>> }
  | { type: 'activity'; key: string; members: ActivityMember[]; live: boolean }

export interface AssistantLayout {
  items: TranscriptItem[]
  footer: boolean
  fileChanges: boolean
  sources: readonly SessionMessageAssistant[]
}

export interface TranscriptLayoutOptions {
  verbosity: TranscriptVerbosity
  grouping: boolean
  showReasoning: boolean
  simpleChatMode: boolean
  sessionBusy: boolean
}

const EXPLORATION_TOOLS = new Set(['read', 'glob', 'grep', 'webfetch', 'websearch'])

const layoutOptionKeys = new WeakMap<AssistantLayout, string>()

function optionKey(options: TranscriptLayoutOptions): string {
  return `${options.verbosity}|${options.grouping}|${options.showReasoning}|${options.simpleChatMode}|${options.sessionBusy}`
}

function isExplorationTool(part: AssistantContentPart): part is SessionMessageAssistantTool {
  return (
    part.type === 'tool' &&
    EXPLORATION_TOOLS.has(part.name.toLowerCase()) &&
    !hasToolRenderableImages(part)
  )
}

function isInvisiblePart(part: AssistantContentPart, showReasoning: boolean): boolean {
  if (part.type === 'text') return part.text.trim().length === 0
  if (part.type === 'reasoning') return !showReasoning || part.text.trim().length === 0
  return false
}

export function isSubagentTool(
  part: SessionMessageAssistant['content'][number],
): part is SessionMessageAssistantTool {
  return part.type === 'tool' && part.name === 'subagent'
}

export function isStandaloneSubAgentMessage(message: SessionMessageInfo): boolean {
  if (message.type !== 'assistant') return false
  if (message.error !== undefined || message.retry !== undefined) return false
  return message.content.length > 0 && message.content.every(isSubagentTool)
}

function buildUngroupedItems(message: SessionMessageAssistant): TranscriptItem[] {
  return message.content.map((part, index) => ({
    type: 'part',
    key: `${part.type}-${index}`,
    messageID: message.id,
    part,
  }))
}

function buildExplorationItems(message: SessionMessageAssistant, showReasoning: boolean): TranscriptItem[] {
  const items: TranscriptItem[] = []
  message.content.forEach((part, index) => {
    if (isInvisiblePart(part, showReasoning)) return
    const previous = items.at(-1)
    if (!isExplorationTool(part)) {
      items.push({ type: 'part', key: `${part.type}-${index}`, messageID: message.id, part })
    } else if (previous?.type === 'exploration') {
      previous.members.push({ type: 'tool', messageID: message.id, part })
    } else {
      items.push({
        type: 'exploration',
        key: `exploration-${part.id}`,
        members: [{ type: 'tool', messageID: message.id, part }],
      })
    }
  })
  return items
}

function sameSources(a: readonly SessionMessageAssistant[], b: readonly SessionMessageAssistant[]): boolean {
  return a.length === b.length && a.every((message, index) => message === b[index])
}

function activityFlagsEqual(previous: AssistantLayout, next: TranscriptItem[]): boolean {
  if (previous.items.length !== next.length) return false
  return previous.items.every((item, index) => {
    const other = next[index]
    if (!other || item.key !== other.key || item.type !== other.type) return false
    if (item.type !== 'activity' || other.type !== 'activity') return true
    return item.live === other.live
  })
}

function reusableLayout(
  previous: AssistantLayout | undefined,
  optionsKey: string,
  sources: readonly SessionMessageAssistant[],
  footer: boolean,
  fileChanges: boolean,
  items: TranscriptItem[],
): AssistantLayout | undefined {
  if (!previous) return undefined
  if (layoutOptionKeys.get(previous) !== optionsKey) return undefined
  if (!sameSources(previous.sources, sources)) return undefined
  if (previous.footer !== footer || previous.fileChanges !== fileChanges) return undefined
  if (!activityFlagsEqual(previous, items)) return undefined
  return previous
}

export function buildTranscriptLayouts(
  messages: SessionMessageInfo[],
  options: TranscriptLayoutOptions,
  previous?: ReadonlyMap<string, AssistantLayout>,
): Map<string, AssistantLayout> {
  const layouts = new Map<string, AssistantLayout>()
  const optionsKey = optionKey(options)
  const ungrouped = options.simpleChatMode || !options.grouping

  for (const message of messages) {
    if (message.type !== 'assistant') continue
    const items = ungrouped ? buildUngroupedItems(message) : buildExplorationItems(message, options.showReasoning)
    const footer = true
    const fileChanges = !options.simpleChatMode
    const sources = [message]
    const reused = reusableLayout(previous?.get(message.id), optionsKey, sources, footer, fileChanges, items)
    if (reused) {
      layouts.set(message.id, reused)
      continue
    }
    const layout: AssistantLayout = { items, footer, fileChanges, sources }
    layoutOptionKeys.set(layout, optionsKey)
    layouts.set(message.id, layout)
  }

  return layouts
}

export function isExplorationComplete(parts: SessionMessageAssistantTool[]): boolean {
  return parts.every((part) => part.state.status === 'completed' || part.state.status === 'error')
}

export function explorationFailureCount(parts: SessionMessageAssistantTool[]): number {
  return parts.filter((part) => part.state.status === 'error').length
}

export function explorationLabel(parts: SessionMessageAssistantTool[]): string {
  const counts = new Map<string, number>()
  parts.forEach((part) => {
    const tool = part.name.toLowerCase()
    const noun = tool === 'grep' || tool === 'glob' || tool === 'websearch' ? 'search' : tool === 'webfetch' ? 'fetch' : tool
    counts.set(noun, (counts.get(noun) ?? 0) + 1)
  })
  const names = [...counts].map(([noun, count]) =>
    `${count} ${count === 1 ? noun : noun === 'search' || noun === 'fetch' ? `${noun}es` : `${noun}s`}`,
  )
  const failures = explorationFailureCount(parts)
  const failureLabel = failures > 0 ? `, ${failures} failed` : ''
  return `${isExplorationComplete(parts) ? 'Explored' : 'Exploring'}: ${names.join(', ')}${failureLabel}`
}
