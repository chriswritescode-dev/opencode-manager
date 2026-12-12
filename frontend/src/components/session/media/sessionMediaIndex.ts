import type {
  PromptFileAttachment,
  SessionMessageAssistantTool,
  SessionMessageInfo,
} from '@opencode-manager/shared/opencode'
import { parseJsonString } from '@opencode-manager/shared/utils'

export type SessionMediaKind = 'image' | 'video' | 'audio'

export type SessionMediaOrigin = 'You' | 'Agent' | 'Tool'

export interface SessionMediaItem {
  id: string
  kind: SessionMediaKind
  name: string
  mime: string
  src: string
  time: number
  origin: SessionMediaOrigin
}

export interface SessionFileItem {
  id: string
  name: string
  mime: string
  time: number
  origin: SessionMediaOrigin
  path?: string
  dataUrl?: string
  url?: string
}

export interface SessionLinkItem {
  id: string
  url: string
  host: string
  time: number
  origin: SessionMediaOrigin
}

export interface SessionMediaIndex {
  media: SessionMediaItem[]
  files: SessionFileItem[]
  links: SessionLinkItem[]
}

export interface BuildSessionMediaIndexOptions {
  directory: string
}

export interface MediaMonthGroup<T> {
  label: string
  items: T[]
}

type CompletedTool = Extract<SessionMessageAssistantTool['state'], { status: 'completed' }>
type ToolFileEntry = Extract<CompletedTool['content'][number], { type: 'file' }>

const URL_PATTERN = /https?:\/\/[^\s<>"']+/g

const MONTH_FORMATTER = new Intl.DateTimeFormat('en', { month: 'long' })
const MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' })

function fnv1a(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

function fnv1aNumber(value: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function mediaKind(mime: string): SessionMediaKind | undefined {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return undefined
}

function dataPayload(uri: string): string | undefined {
  if (!uri.startsWith('data:')) return undefined
  const comma = uri.indexOf(',')
  if (comma < 0) return undefined
  if (!uri.slice(5, comma).includes(';base64')) return undefined
  return uri.slice(comma + 1)
}

function normalizeUrl(value: string): string | undefined {
  try {
    const url = new URL(value)
    url.hash = ''
    if (url.pathname !== '/' && url.pathname.endsWith('/')) {
      url.pathname = url.pathname.slice(0, -1)
    }
    return url.toString()
  } catch {
    return undefined
  }
}

function normalizePath(path: string, directory: string): string {
  const normalizedDirectory = directory.replace(/\\/g, '/').replace(/\/+$/, '')
  let normalized = path.replace(/\\/g, '/')
  if (normalizedDirectory && normalized === normalizedDirectory) {
    normalized = ''
  } else if (normalizedDirectory && normalized.startsWith(`${normalizedDirectory}/`)) {
    normalized = normalized.slice(normalizedDirectory.length + 1)
  }
  while (normalized.startsWith('./')) normalized = normalized.slice(2)
  return normalized.replace(/\/{2,}/g, '/').replace(/\/+$/, '')
}

function fileNameFromUri(uri: string): string | undefined {
  if (uri.startsWith('data:')) return undefined
  try {
    const pathname = decodeURIComponent(new URL(uri).pathname)
    const segments = pathname.split('/').filter(Boolean)
    return segments.at(-1)
  } catch {
    return undefined
  }
}

function fileUriPath(uri: string): string | undefined {
  if (!uri.startsWith('file://')) return undefined
  try {
    return decodeURIComponent(new URL(uri).pathname)
  } catch {
    return undefined
  }
}

function trimmedUrl(value: string): string {
  return value.replace(/[.,;:!]+$/, '').replace(/[)\]]+$/, '')
}

function addLink(
  links: Map<string, SessionLinkItem>,
  rawUrl: string,
  time: number,
  origin: SessionMediaOrigin,
): void {
  const normalized = normalizeUrl(trimmedUrl(rawUrl))
  if (!normalized) return
  if (links.has(normalized)) return
  links.set(normalized, {
    id: `link:${normalized}`,
    url: normalized,
    host: new URL(normalized).host,
    time,
    origin,
  })
}

function collectLinks(
  links: Map<string, SessionLinkItem>,
  text: string,
  time: number,
  origin: SessionMediaOrigin,
): void {
  for (const match of text.matchAll(URL_PATTERN)) {
    addLink(links, match[0], time, origin)
  }
}

function addAttachment(
  media: Map<string, SessionMediaItem>,
  files: Map<string, SessionFileItem>,
  attachment: PromptFileAttachment,
  time: number,
): void {
  const src = `data:${attachment.mime};base64,${attachment.data}`
  const kind = mediaKind(attachment.mime)
  const key = `data:${fnv1a(attachment.data)}`
  const name = attachment.name || attachment.mime
  const id = `${kind ? 'media' : 'file'}:${key}`
  if (kind) {
    if (media.has(key)) return
    media.set(key, { id, kind, name, mime: attachment.mime, src, time, origin: 'You' })
    return
  }
  if (files.has(key)) return
  files.set(key, { id, name, mime: attachment.mime, dataUrl: src, time, origin: 'You' })
}

function addToolFile(
  media: Map<string, SessionMediaItem>,
  files: Map<string, SessionFileItem>,
  entry: ToolFileEntry,
  time: number,
): void {
  const kind = mediaKind(entry.mime)
  const payload = dataPayload(entry.uri)
  const key = payload !== undefined
    ? `data:${fnv1a(payload)}`
    : `url:${normalizeUrl(entry.uri) ?? entry.uri}`
  const name = entry.name || fileNameFromUri(entry.uri) || entry.mime
  const origin: SessionMediaOrigin = 'Tool'
  if (kind) {
    if (media.has(key)) return
    media.set(key, { id: `media:${key}`, kind, name, mime: entry.mime, src: entry.uri, time, origin })
    return
  }
  if (files.has(key)) return
  const path = fileUriPath(entry.uri)
  if (path !== undefined) {
    files.set(key, { id: `file:${key}`, name, mime: entry.mime, path, time, origin })
    return
  }
  if (payload !== undefined) {
    files.set(key, { id: `file:${key}`, name, mime: entry.mime, dataUrl: entry.uri, time, origin })
    return
  }
  files.set(key, { id: `file:${key}`, name, mime: entry.mime, url: entry.uri, time, origin })
}

function addToolPath(
  files: Map<string, SessionFileItem>,
  path: string,
  directory: string,
  time: number,
): void {
  const normalized = normalizePath(path, directory)
  if (!normalized) return
  if (files.has(`path:${normalized}`)) return
  const name = normalized.split('/').filter(Boolean).at(-1) ?? normalized
  files.set(`path:${normalized}`, {
    id: `file:path:${normalized}`,
    name,
    mime: '',
    path,
    time,
    origin: 'Tool',
  })
}

const PATH_TOOL_NAMES: ReadonlySet<string> = new Set(['read', 'edit', 'write'])

function addToolPart(
  media: Map<string, SessionMediaItem>,
  files: Map<string, SessionFileItem>,
  links: Map<string, SessionLinkItem>,
  part: SessionMessageAssistantTool,
  directory: string,
  time: number,
): void {
  if (part.state.status === 'error') return
  if (part.state.status !== 'streaming') {
    const path = parseJsonString(part.state.input.filePath) ?? parseJsonString(part.state.input.path)
    if (path && PATH_TOOL_NAMES.has(part.name)) {
      addToolPath(files, path, directory, time)
    }
  }
  if (part.state.status !== 'completed') return
  for (const entry of part.state.content) {
    if (entry.type === 'text') {
      collectLinks(links, entry.text, time, 'Tool')
      continue
    }
    addToolFile(media, files, entry, time)
  }
}

function sortNewestFirst<T extends { time: number }>(items: T[]): T[] {
  return items.sort((left, right) => right.time - left.time)
}

export function buildSessionMediaIndex(
  messages: readonly SessionMessageInfo[],
  options: BuildSessionMediaIndexOptions,
): SessionMediaIndex {
  const media = new Map<string, SessionMediaItem>()
  const files = new Map<string, SessionFileItem>()
  const links = new Map<string, SessionLinkItem>()

  for (const message of messages) {
    const time = message.time.created
    if (message.type === 'user') {
      for (const attachment of message.files ?? []) {
        addAttachment(media, files, attachment, time)
      }
      collectLinks(links, message.text, time, 'You')
      continue
    }
    if (message.type !== 'assistant' || message.error) continue
    for (const part of message.content) {
      if (part.type === 'text') {
        collectLinks(links, part.text, time, 'Agent')
        continue
      }
      if (part.type === 'tool') {
        addToolPart(media, files, links, part, options.directory, time)
      }
    }
  }

  return {
    media: sortNewestFirst([...media.values()]),
    files: sortNewestFirst([...files.values()]),
    links: sortNewestFirst([...links.values()]),
  }
}

export function groupByMonth<T extends { time: number }>(
  items: readonly T[],
  now: number,
): MediaMonthGroup<T>[] {
  const current = new Date(now)
  const groups = new Map<string, MediaMonthGroup<T>>()
  for (const item of items) {
    const date = new Date(item.time)
    const key = `${date.getFullYear()}-${date.getMonth()}`
    const existing = groups.get(key)
    if (existing) {
      existing.items.push(item)
      continue
    }
    const label = date.getFullYear() === current.getFullYear()
      ? (date.getMonth() === current.getMonth()
        ? 'This Month'
        : MONTH_FORMATTER.format(date))
      : MONTH_YEAR_FORMATTER.format(date)
    groups.set(key, { label, items: [item] })
  }
  return [...groups.values()]
}

export function waveformBars(seed: string, count: number): number[] {
  const bars: number[] = []
  let state = fnv1aNumber(seed)
  for (let index = 0; index < count; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    const unit = state / 0xffffffff
    bars.push(Math.round((0.25 + unit * 0.75) * 100) / 100)
  }
  return bars
}
