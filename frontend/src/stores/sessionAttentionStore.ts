import { create } from 'zustand'
import { parseJsonText } from '@opencode-manager/shared/utils'
import { z } from 'zod'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

export const SESSION_ATTENTION_STORAGE_KEY = 'oc:session-attention:v1'

const MAX_ATTENTION_RECORDS = 2000

export interface SessionAttentionRecord {
  lastViewedAt?: number
  manualUnread?: boolean
  muted?: boolean
  hidden?: boolean
}

export interface SessionAttentionState {
  version: 1
  baselines: Record<string, number>
  records: Record<string, SessionAttentionRecord>
}

export interface SessionAttentionLiveSession {
  title: string
  path: string
  activityAt?: number
  projectName?: string
  directory?: string
}

export interface SessionAttentionLiveSummary {
  serverId: string | null
  unreadCount: number
  needsInputCount: number
  sessions: Record<string, SessionAttentionLiveSession>
}

export interface SessionUnreadInput {
  record?: SessionAttentionRecord
  baseline?: number
  activityAt: number
}

export interface SessionIndicatorInput {
  needsInput: boolean
  running: boolean
  unread: boolean
}

export type SessionRowIndicator = 'needs-input' | 'running' | 'unread' | null

const sessionAttentionRecordSchema = z.object({
  lastViewedAt: z.number().optional(),
  manualUnread: z.boolean().optional(),
  muted: z.boolean().optional(),
  hidden: z.boolean().optional(),
})

const sessionAttentionStateSchema = z.object({
  version: z.literal(1),
  baselines: z.record(z.string(), z.number()),
  records: z.record(z.string(), sessionAttentionRecordSchema),
})

const EMPTY_LIVE_SUMMARY: SessionAttentionLiveSummary = {
  serverId: null,
  unreadCount: 0,
  needsInputCount: 0,
  sessions: {},
}

export function attentionKey(serverId: string, sessionId: string): string {
  return `${serverId}:${sessionId}`
}

function emptyAttentionState(): SessionAttentionState {
  return { version: 1, baselines: {}, records: {} }
}

function readAttentionSnapshot(state: SessionAttentionState): SessionAttentionState {
  return { version: 1, baselines: state.baselines, records: state.records }
}

export function serializeAttention(state: SessionAttentionState): string {
  return JSON.stringify(readAttentionSnapshot(state))
}

export function parseAttention(text: string | null | undefined): SessionAttentionState {
  if (!text) return emptyAttentionState()
  const outer = parseJsonText(text)
  const inner = z.string().safeParse(outer)
  const parsed = sessionAttentionStateSchema.safeParse(inner.success ? parseJsonText(inner.data) : outer)
  return parsed.success ? parsed.data : emptyAttentionState()
}

export function isSessionUnread({ record, baseline, activityAt }: SessionUnreadInput): boolean {
  if (record?.muted) return false
  if (record?.manualUnread === true) return true
  return activityAt > (record?.lastViewedAt ?? baseline ?? Number.POSITIVE_INFINITY)
}

export function sessionRowIndicator({ needsInput, running, unread }: SessionIndicatorInput): SessionRowIndicator {
  if (needsInput) return 'needs-input'
  if (running) return 'running'
  if (unread) return 'unread'
  return null
}

function recordRank(record: SessionAttentionRecord): number {
  if (record.hidden || record.muted || record.manualUnread) return Number.MAX_SAFE_INTEGER
  return record.lastViewedAt ?? -1
}

function pruneRecords(records: Record<string, SessionAttentionRecord>) {
  const keys = Object.keys(records)
  if (keys.length <= MAX_ATTENTION_RECORDS) return records
  const kept = keys
    .sort((a, b) => recordRank(records[a]) - recordRank(records[b]))
    .slice(keys.length - MAX_ATTENTION_RECORDS)
  return Object.fromEntries(kept.map((key) => [key, records[key]]))
}

function updateRecord(
  state: SessionAttentionState,
  key: string,
  update: (record: SessionAttentionRecord) => SessionAttentionRecord,
): SessionAttentionState {
  const current = state.records[key] ?? {}
  const next = update(current)
  const records = { ...state.records }
  if (Object.keys(next).length === 0) {
    delete records[key]
  } else {
    records[key] = next
  }
  return { version: 1, baselines: state.baselines, records: pruneRecords(records) }
}

interface SessionAttentionStore extends SessionAttentionState {
  live: SessionAttentionLiveSummary
  ensureBaseline: (serverId: string, now: number) => void
  markViewed: (serverId: string, sessionId: string, at: number) => void
  markManyViewed: (serverId: string, sessionIds: readonly string[], at: number) => void
  restoreRecords: (serverId: string, snapshot: Readonly<Record<string, SessionAttentionRecord | undefined>>) => void
  setUnread: (serverId: string, sessionId: string, unread: boolean) => void
  setMuted: (serverId: string, sessionId: string, muted: boolean) => void
  setHidden: (serverId: string, sessionId: string, hidden: boolean) => void
  forget: (serverId: string, sessionId: string) => void
  publishLive: (summary: SessionAttentionLiveSummary) => void
}

function persist(state: SessionAttentionState): void {
  writeStoredValue(SESSION_ATTENTION_STORAGE_KEY, serializeAttention(state))
}

const initialAttention = parseAttention(readStoredValue(SESSION_ATTENTION_STORAGE_KEY))

export const useSessionAttentionStore = create<SessionAttentionStore>()((set, get) => ({
  ...initialAttention,
  live: EMPTY_LIVE_SUMMARY,
  ensureBaseline: (serverId, now) => {
    const state = get()
    if (state.baselines[serverId] !== undefined) return
    const next: SessionAttentionState = {
      version: 1,
      baselines: { ...state.baselines, [serverId]: now },
      records: state.records,
    }
    persist(next)
    set({ baselines: next.baselines })
  },
  markViewed: (serverId, sessionId, at) => {
    const state = get()
    const key = attentionKey(serverId, sessionId)
    const current = state.records[key]
    if (current && (current.lastViewedAt ?? 0) >= at && current.manualUnread === false) return
    const next = updateRecord(state, key, (record) => ({
      ...record,
      lastViewedAt: Math.max(record.lastViewedAt ?? 0, at),
      manualUnread: false,
    }))
    persist(next)
    set({ records: next.records })
  },
  markManyViewed: (serverId, sessionIds, at) => {
    if (sessionIds.length === 0) return
    const state = get()
    const records = { ...state.records }
    for (const sessionId of sessionIds) {
      const key = attentionKey(serverId, sessionId)
      const record = records[key] ?? {}
      const liveActivityAt = state.live.serverId === serverId ? (state.live.sessions[sessionId]?.activityAt ?? 0) : 0
      records[key] = {
        ...record,
        lastViewedAt: Math.max(record.lastViewedAt ?? 0, at, liveActivityAt),
        manualUnread: false,
      }
    }
    const next: SessionAttentionState = { version: 1, baselines: state.baselines, records: pruneRecords(records) }
    persist(next)
    set({ records: next.records })
  },
  restoreRecords: (serverId, snapshot) => {
    const entries = Object.entries(snapshot)
    if (entries.length === 0) return
    const state = get()
    const records = { ...state.records }
    for (const [sessionId, entry] of entries) {
      const key = attentionKey(serverId, sessionId)
      if (entry === undefined) {
        delete records[key]
      } else {
        records[key] = { ...entry }
      }
    }
    const next: SessionAttentionState = { version: 1, baselines: state.baselines, records: pruneRecords(records) }
    persist(next)
    set({ records: next.records })
  },
  setUnread: (serverId, sessionId, unread) => {
    const state = get()
    const key = attentionKey(serverId, sessionId)
    const liveActivityAt = state.live.serverId === serverId ? (state.live.sessions[sessionId]?.activityAt ?? 0) : 0
    const next = updateRecord(state, key, (record) => ({
      ...record,
      manualUnread: unread,
      lastViewedAt: unread ? record.lastViewedAt : Math.max(record.lastViewedAt ?? 0, Date.now(), liveActivityAt),
    }))
    persist(next)
    set({ records: next.records })
  },
  setMuted: (serverId, sessionId, muted) => {
    const state = get()
    const key = attentionKey(serverId, sessionId)
    const next = updateRecord(state, key, (record) => ({ ...record, muted }))
    persist(next)
    set({ records: next.records })
  },
  setHidden: (serverId, sessionId, hidden) => {
    const state = get()
    const key = attentionKey(serverId, sessionId)
    const next = updateRecord(state, key, (record) => ({ ...record, hidden }))
    persist(next)
    set({ records: next.records })
  },
  forget: (serverId, sessionId) => {
    const state = get()
    const key = attentionKey(serverId, sessionId)
    if (!(key in state.records)) return
    const records = { ...state.records }
    delete records[key]
    const next: SessionAttentionState = { version: 1, baselines: state.baselines, records }
    persist(next)
    set({ records })
  },
  publishLive: (summary) => set({ live: summary }),
}))
