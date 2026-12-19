import type { SessionMessageAssistant, SessionMessageAssistantTool, SessionMessageInfo } from '@opencode-manager/shared/opencode'
import type { TranscriptVerbosity } from '@opencode-manager/shared/schemas'
import { hasToolRenderableImages } from '@/components/message/ToolContentFiles'
import { readShowArtifactCall } from '@/lib/artifactTool'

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

const ACTIVITY_CATEGORY_ORDER = ['command', 'edit', 'thought', 'read', 'search', 'fetch', 'tool'] as const

type ActivityPart = SessionMessageAssistantTool | Extract<AssistantContentPart, { type: 'reasoning' }>
type ActivityItem = Extract<TranscriptItem, { type: 'activity' }>

interface LowLayoutDraft {
  message: SessionMessageAssistant
  items: TranscriptItem[]
  footer: boolean
  fileChanges: boolean
  sources: SessionMessageAssistant[]
}

const layoutOptionKeys = new WeakMap<AssistantLayout, string>()

function optionKey(options: TranscriptLayoutOptions): string {
  return `${options.verbosity}|${options.grouping}|${options.showReasoning}|${options.simpleChatMode}`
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

function isActivityPart(part: AssistantContentPart): part is ActivityPart {
  if (part.type === 'reasoning') return true
  if (part.type !== 'tool') return false
  if (part.name === 'question') return false
  if (hasToolRenderableImages(part)) return false
  return readShowArtifactCall(part) === undefined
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

function addSource(sources: SessionMessageAssistant[], message: SessionMessageAssistant): void {
  if (!sources.includes(message)) sources.push(message)
}

function isRenderableLowDraft(draft: LowLayoutDraft, options: TranscriptLayoutOptions): boolean {
  if (draft.message.error !== undefined || draft.message.retry !== undefined) return true
  if (draft.items.length > 0) return true
  return (
    !options.simpleChatMode &&
    draft.fileChanges &&
    (draft.message.snapshot?.files?.length ?? 0) > 0
  )
}

function buildLowLayouts(messages: SessionMessageInfo[], options: TranscriptLayoutOptions): LowLayoutDraft[] {
  const drafts: LowLayoutDraft[] = []
  let open: { item: ActivityItem; owner: LowLayoutDraft } | null = null
  let turnDrafts: LowLayoutDraft[] = []

  const placeTurnFooter = (draft: LowLayoutDraft) => {
    if (isRenderableLowDraft(draft, options)) {
      draft.footer = true
      return
    }
    draft.footer = false
    if (turnDrafts.some((candidate) => candidate.footer && isRenderableLowDraft(candidate, options))) return
    for (let index = turnDrafts.length - 2; index >= 0; index -= 1) {
      const candidate = turnDrafts[index]
      if (candidate && isRenderableLowDraft(candidate, options)) {
        candidate.footer = true
        return
      }
    }
  }

  const closeTurn = () => {
    if (turnDrafts.length > 0 && !turnDrafts.some((draft) => draft.footer)) {
      const last = turnDrafts[turnDrafts.length - 1]
      if (last) placeTurnFooter(last)
    }
    turnDrafts = []
  }

  for (const message of messages) {
    if (message.type !== 'assistant') {
      closeTurn()
      open = null
      continue
    }

    if (isStandaloneSubAgentMessage(message)) {
      closeTurn()
      open = null
      drafts.push({
        message,
        items: buildUngroupedItems(message),
        footer: true,
        fileChanges: !options.simpleChatMode,
        sources: [message],
      })
      continue
    }

    const draft: LowLayoutDraft = {
      message,
      items: [],
      footer: false,
      fileChanges: !options.simpleChatMode,
      sources: [message],
    }
    drafts.push(draft)
    turnDrafts.push(draft)

    for (let index = 0; index < message.content.length; index += 1) {
      const part = message.content[index]
      if (!part || isInvisiblePart(part, options.showReasoning)) continue
      if (!isActivityPart(part)) {
        draft.items.push({ type: 'part', key: `${part.type}-${index}`, messageID: message.id, part })
        open = null
        continue
      }
      if (!open) {
        const item: ActivityItem = {
          type: 'activity',
          key: `activity-${message.id}-${index}`,
          members: [],
          live: false,
        }
        draft.items.push(item)
        open = { item, owner: draft }
      } else if (open.owner !== draft) {
        addSource(open.owner.sources, message)
      }
      open.item.members.push(
        part.type === 'reasoning'
          ? { type: 'reasoning', messageID: message.id, part }
          : { type: 'tool', messageID: message.id, part },
      )
    }

    if (message.error !== undefined || message.retry !== undefined) {
      draft.fileChanges = true
      open = null
      placeTurnFooter(draft)
      continue
    }

    if (message.finish === 'tool-calls') {
      draft.footer = false
      const files = message.snapshot?.files
      if (files && files.length > 0 && open) {
        open.item.members.push({
          type: 'files',
          messageID: message.id,
          files,
          snapshot: message.snapshot?.end,
        })
        if (open.owner !== draft) addSource(open.owner.sources, message)
        draft.fileChanges = false
      } else {
        draft.fileChanges = true
      }
      continue
    }

    if (message.finish === undefined && message.time.completed === undefined) {
      draft.fileChanges = true
      if (!options.sessionBusy || (open === null && isRenderableLowDraft(draft, options))) {
        placeTurnFooter(draft)
      }
      continue
    }

    draft.fileChanges = true
    open = null
    placeTurnFooter(draft)
  }

  if (!options.sessionBusy) closeTurn()

  for (const draft of drafts) {
    for (const item of draft.items) {
      if (item.type !== 'activity') continue
      const runningMember = item.members.some(
        (member) =>
          member.type === 'tool' &&
          (member.part.state.status === 'streaming' || member.part.state.status === 'running'),
      )
      item.live = runningMember || (options.sessionBusy && open?.item === item)
    }
  }

  return drafts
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

  if (options.verbosity === 'low' && !ungrouped) {
    for (const draft of buildLowLayouts(messages, options)) {
      const reused = reusableLayout(
        previous?.get(draft.message.id),
        optionsKey,
        draft.sources,
        draft.footer,
        draft.fileChanges,
        draft.items,
      )
      if (reused) {
        layouts.set(draft.message.id, reused)
        continue
      }
      const layout: AssistantLayout = {
        items: draft.items,
        footer: draft.footer,
        fileChanges: draft.fileChanges,
        sources: draft.sources,
      }
      layoutOptionKeys.set(layout, optionsKey)
      layouts.set(draft.message.id, layout)
    }
    return layouts
  }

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

function countLabel(noun: string, count: number): string {
  const suffix = count === 1 ? '' : noun === 'search' || noun === 'fetch' ? 'es' : 's'
  return `${count} ${noun}${suffix}`
}

export function explorationLabel(parts: SessionMessageAssistantTool[]): string {
  const counts = new Map<string, number>()
  parts.forEach((part) => {
    const tool = part.name.toLowerCase()
    const noun = tool === 'grep' || tool === 'glob' || tool === 'websearch' ? 'search' : tool === 'webfetch' ? 'fetch' : tool
    counts.set(noun, (counts.get(noun) ?? 0) + 1)
  })
  const names = [...counts].map(([noun, count]) => countLabel(noun, count))
  const failures = explorationFailureCount(parts)
  const failureLabel = failures > 0 ? `, ${failures} failed` : ''
  return `${isExplorationComplete(parts) ? 'Explored' : 'Exploring'}: ${names.join(', ')}${failureLabel}`
}

function toolCategory(name: string): (typeof ACTIVITY_CATEGORY_ORDER)[number] {
  const tool = name.toLowerCase()
  if (tool === 'shell' || tool === 'bash') return 'command'
  if (tool === 'edit' || tool === 'write' || tool === 'patch' || tool === 'apply_patch') return 'edit'
  if (tool === 'read') return 'read'
  if (tool === 'grep' || tool === 'glob' || tool === 'websearch') return 'search'
  if (tool === 'webfetch') return 'fetch'
  return 'tool'
}

function memberCategory(member: ActivityMember): (typeof ACTIVITY_CATEGORY_ORDER)[number] | undefined {
  if (member.type === 'reasoning') return 'thought'
  if (member.type === 'tool') return toolCategory(member.part.name)
  return undefined
}

function currentActivity(member: ActivityMember): string | undefined {
  if (member.type === 'reasoning') return 'Thinking…'
  if (member.type !== 'tool') return undefined
  const status = member.part.state.status
  if (status !== 'running' && status !== 'streaming') return undefined
  const category = toolCategory(member.part.name)
  const noun = category === 'tool' ? member.part.name : category
  return status === 'streaming' ? `Preparing ${noun}…` : `Running ${noun}…`
}

export function activityFailureCount(members: ActivityMember[]): number {
  return members.filter((member) => member.type === 'tool' && member.part.state.status === 'error').length
}

export function activityLabel(members: ActivityMember[], live: boolean): string {
  const counts = new Map<(typeof ACTIVITY_CATEGORY_ORDER)[number], number>()
  members.forEach((member) => {
    const category = memberCategory(member)
    if (!category) return
    counts.set(category, (counts.get(category) ?? 0) + 1)
  })
  const names: string[] = []
  for (const category of ACTIVITY_CATEGORY_ORDER) {
    const count = counts.get(category) ?? 0
    if (count > 0) names.push(countLabel(category, count))
  }
  const failures = activityFailureCount(members)
  const failureLabel = failures > 0 ? `, ${failures} failed` : ''
  const countsLabel = `${names.join(', ')}${failureLabel}`
  const last = members.at(-1)
  const current = live && last ? currentActivity(last) : undefined
  if (!current) return countsLabel
  if (members.length <= 1) return current
  return `${current} · ${countsLabel}`
}
