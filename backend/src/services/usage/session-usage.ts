import {
  isSessionNotFoundError,
  type ModelRef,
  type SessionInfo,
  type SessionMessageAssistant,
  type SessionStatsModelUsage,
  type TokenUsageInfo,
} from '@opencode-manager/shared/opencode'
import type {
  SessionUsageBreakdownResponse,
  SessionUsageResponse,
  UsageFigures,
  UsageServerResult,
  UsageUnavailable,
} from '@opencode-manager/shared/schemas'
import type { OpenCodeClient } from '../opencode/client'
import {
  addUsageTokens,
  calculateCacheSavings,
  emptyUsageTokens,
  remainderFigures,
  summarizeModels,
  usageTokensFromInfo,
  type UsageCatalog,
  type UsageSource,
} from './aggregate'

const MAX_DESCENDANT_DEPTH = 3
const SESSION_LIST_LIMIT = 100
const MESSAGE_LIST_LIMIT = 200
const MAX_BREAKDOWN_STEPS = 5000
const MAX_KEPT_SESSIONS = 500

export interface SessionKeptFigures {
  steps: number
  usages: SessionStatsModelUsage[]
  outputReasoningTokens: number
  streamedMs: number
  timedSteps: number
}

export interface SessionFiguresEntry {
  fingerprint: string
  figures: SessionKeptFigures
}

export interface SessionUsageRuntime {
  client: OpenCodeClient
  serverId: string
  signal: AbortSignal
  timeoutError: () => Error
  acquireSlot: () => Promise<() => void>
  loadCatalog: (directory: string | undefined) => Promise<UsageCatalog>
  describeFailure: (cause: unknown) => UsageServerResult
  sessionFigures: Map<string, SessionFiguresEntry>
}

interface SessionTree {
  root: SessionInfo
  sessions: SessionInfo[]
}

interface ModelUsageAccumulator {
  model: ModelRef
  steps: number
  cost: number
  tokens: TokenUsageInfo
}

interface SessionReadResult {
  figures: SessionKeptFigures
  truncated: boolean
}

function zeroTokenInfo(): TokenUsageInfo {
  return { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
}

function addTokenInfo(left: TokenUsageInfo, right: TokenUsageInfo): TokenUsageInfo {
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    reasoning: left.reasoning + right.reasoning,
    cache: {
      read: left.cache.read + right.cache.read,
      write: left.cache.write + right.cache.write,
    },
  }
}

function failureResult(runtime: SessionUsageRuntime, cause: unknown): UsageUnavailable {
  const effective = runtime.signal.aborted ? runtime.timeoutError() : cause
  return {
    status: 'unavailable',
    serverId: runtime.serverId,
    servers: [runtime.describeFailure(effective)],
  }
}

async function withSlot<Value>(runtime: SessionUsageRuntime, action: () => Promise<Value>): Promise<Value> {
  const release = await runtime.acquireSlot()
  try {
    const value = await action()
    if (runtime.signal.aborted) throw runtime.timeoutError()
    return value
  } finally {
    release()
  }
}

async function loadSessionTree(runtime: SessionUsageRuntime, rootSessionId: string): Promise<SessionTree> {
  const root = await withSlot(runtime, () =>
    runtime.client.api.session.get({ sessionID: rootSessionId }, { signal: runtime.signal }),
  )
  const sessions: SessionInfo[] = [root]
  const seen = new Set<string>([root.id])
  let frontier: SessionInfo[] = [root]
  for (let depth = 0; depth < MAX_DESCENDANT_DEPTH; depth += 1) {
    const next: SessionInfo[] = []
    for (const parent of frontier) {
      let cursor: string | undefined
      for (;;) {
        const page = await withSlot(runtime, () =>
          cursor === undefined
            ? runtime.client.api.session.list(
                { parentID: parent.id, limit: SESSION_LIST_LIMIT },
                { signal: runtime.signal },
              )
            : runtime.client.api.session.list(
                { parentID: parent.id, limit: SESSION_LIST_LIMIT, cursor },
                { signal: runtime.signal },
              ),
        )
        for (const child of page.data) {
          if (seen.has(child.id)) continue
          seen.add(child.id)
          next.push(child)
        }
        const nextCursor = page.cursor.next
        if (nextCursor === undefined || nextCursor === null || nextCursor.length === 0) break
        cursor = nextCursor
      }
    }
    if (next.length === 0) break
    for (const child of next) sessions.push(child)
    frontier = next
  }
  return { root, sessions }
}

function addMessageUsage(target: Map<string, ModelUsageAccumulator>, message: SessionMessageAssistant): void {
  const providerID = message.model.providerID
  const modelID = message.model.id
  const variant = message.model.variant
  const key = JSON.stringify([providerID, modelID, variant ?? null])
  const tokens = message.tokens ?? zeroTokenInfo()
  const cost = message.cost ?? 0
  const existing = target.get(key)
  if (existing !== undefined) {
    existing.steps += 1
    existing.cost += cost
    existing.tokens = addTokenInfo(existing.tokens, tokens)
    return
  }
  const model: ModelRef =
    variant !== undefined ? { id: modelID, providerID, variant } : { id: modelID, providerID }
  target.set(key, { model, steps: 1, cost, tokens: addTokenInfo(zeroTokenInfo(), tokens) })
}

async function readSessionFigures(
  runtime: SessionUsageRuntime,
  session: SessionInfo,
  countedSteps: number,
): Promise<SessionReadResult> {
  const usageMap = new Map<string, ModelUsageAccumulator>()
  let steps = 0
  let outputReasoningTokens = 0
  let streamedMs = 0
  let timedSteps = 0
  let truncated = false
  let cursor: string | undefined
  for (;;) {
    const page = await withSlot(runtime, () =>
      cursor === undefined
        ? runtime.client.api.message.list(
            {
              sessionID: session.id,
              type: 'assistant',
              limit: MESSAGE_LIST_LIMIT,
              order: 'desc',
            },
            { signal: runtime.signal },
          )
        : runtime.client.api.message.list(
            {
              sessionID: session.id,
              type: 'assistant',
              limit: MESSAGE_LIST_LIMIT,
              cursor,
            },
            { signal: runtime.signal },
          ),
    )
    for (const message of page.data) {
      if (message.type !== 'assistant') continue
      if (session.fork !== undefined && message.time.created < session.time.created) continue
      if (countedSteps + steps >= MAX_BREAKDOWN_STEPS) {
        truncated = true
        break
      }
      steps += 1
      addMessageUsage(usageMap, message)
      if (
        message.tokens !== undefined &&
        message.time.streamed !== undefined &&
        message.time.streamed > message.time.created
      ) {
        outputReasoningTokens += message.tokens.output + message.tokens.reasoning
        streamedMs += message.time.streamed - message.time.created
        timedSteps += 1
      }
    }
    if (truncated) break
    if (page.data.length < MESSAGE_LIST_LIMIT) break
    if (countedSteps + steps >= MAX_BREAKDOWN_STEPS) {
      truncated = true
      break
    }
    const nextCursor = page.cursor.next
    if (nextCursor === undefined || nextCursor === null || nextCursor.length === 0) break
    cursor = nextCursor
  }
  const usages: SessionStatsModelUsage[] = []
  for (const usage of usageMap.values()) {
    usages.push({ model: usage.model, steps: usage.steps, tokens: usage.tokens, cost: usage.cost })
  }
  return {
    figures: { steps, usages, outputReasoningTokens, streamedMs, timedSteps },
    truncated,
  }
}

function sessionFingerprint(session: SessionInfo): string {
  return JSON.stringify([
    session.time.updated,
    session.cost,
    session.tokens.input,
    session.tokens.output,
    session.tokens.reasoning,
    session.tokens.cache.read,
    session.tokens.cache.write,
  ])
}

function trimKeptSessions(sessionFigures: Map<string, SessionFiguresEntry>): void {
  while (sessionFigures.size > MAX_KEPT_SESSIONS) {
    const oldest = sessionFigures.keys().next().value
    if (oldest === undefined) break
    sessionFigures.delete(oldest)
  }
}

export async function loadSessionTotals(
  runtime: SessionUsageRuntime,
  sessionId: string,
): Promise<SessionUsageResponse> {
  try {
    const tree = await loadSessionTree(runtime, sessionId)
    let cost = 0
    let tokens = emptyUsageTokens()
    for (const session of tree.sessions) {
      cost += session.cost
      tokens = addUsageTokens(tokens, usageTokensFromInfo(session.tokens))
    }
    return {
      status: 'available',
      serverId: runtime.serverId,
      sessionId,
      subagents: tree.sessions.length - 1,
      cost,
      tokens,
    }
  } catch (cause) {
    if (!runtime.signal.aborted && isSessionNotFoundError(cause)) throw cause
    return failureResult(runtime, cause)
  }
}

export async function loadSessionBreakdown(
  runtime: SessionUsageRuntime,
  sessionId: string,
): Promise<SessionUsageBreakdownResponse> {
  try {
    const tree = await loadSessionTree(runtime, sessionId)
    let countedSteps = 0
    let totalCost = 0
    let totalTokens = emptyUsageTokens()
    for (const session of tree.sessions) {
      totalCost += session.cost
      totalTokens = addUsageTokens(totalTokens, usageTokensFromInfo(session.tokens))
    }
    const usages: SessionStatsModelUsage[] = []
    let outputReasoningTokens = 0
    let streamedMs = 0
    let timedSteps = 0
    let truncated = false
    const appendFigures = (figures: SessionKeptFigures): void => {
      for (const usage of figures.usages) usages.push(usage)
      outputReasoningTokens += figures.outputReasoningTokens
      streamedMs += figures.streamedMs
      timedSteps += figures.timedSteps
    }
    for (const session of tree.sessions) {
      const remaining = MAX_BREAKDOWN_STEPS - countedSteps
      if (remaining <= 0) {
        truncated = true
        break
      }
      const fingerprint = sessionFingerprint(session)
      const cached = runtime.sessionFigures.get(session.id)
      if (cached !== undefined && cached.fingerprint === fingerprint) {
        if (cached.figures.steps > remaining) {
          truncated = true
          break
        }
        runtime.sessionFigures.delete(session.id)
        runtime.sessionFigures.set(session.id, cached)
        appendFigures(cached.figures)
        countedSteps += cached.figures.steps
        continue
      }
      if (cached !== undefined) runtime.sessionFigures.delete(session.id)
      const read = await readSessionFigures(runtime, session, countedSteps)
      if (runtime.signal.aborted) throw runtime.timeoutError()
      appendFigures(read.figures)
      countedSteps += read.figures.steps
      if (read.truncated) {
        truncated = true
        break
      }
      runtime.sessionFigures.set(session.id, { fingerprint, figures: read.figures })
      trimKeptSessions(runtime.sessionFigures)
    }
    const catalog = await runtime.loadCatalog(tree.root.location.directory)
    if (runtime.signal.aborted) throw runtime.timeoutError()
    const sources: UsageSource[] = [{ usages, catalog }]
    const summary = summarizeModels(sources)
    const cacheSavings = calculateCacheSavings(sources)
    const totalsFigures: UsageFigures = { steps: countedSteps, cost: totalCost, tokens: totalTokens }
    const other = truncated ? null : remainderFigures(totalsFigures, usages)
    const tokensPerSecond = timedSteps === 0 ? null : (outputReasoningTokens * 1000) / streamedMs
    return {
      status: 'available',
      serverId: runtime.serverId,
      sessionId,
      steps: countedSteps,
      cacheSavings,
      unpricedTokenShare: summary.unpricedTokenShare,
      tokensPerSecond,
      providers: summary.providers,
      other,
      truncated,
    }
  } catch (cause) {
    if (!runtime.signal.aborted && isSessionNotFoundError(cause)) throw cause
    return failureResult(runtime, cause)
  }
}
