import type { AgentInfo, SessionInfo } from '@opencode-manager/shared/opencode'
import type { BackgroundSessionPopupFilters } from '@opencode-manager/shared/schemas'
import type { PendingForm, PendingPermission } from '@/contexts/event-context'

const WALKTHROUGH_TITLE_PREFIX = 'Walkthrough · '

export function collectExcludedAutomatedAgentIds(
  agents: readonly Pick<AgentInfo, 'id' | 'name' | 'mode' | 'hidden'>[] | undefined,
): Set<string> {
  const excluded = new Set<string>()
  if (!agents) return excluded
  for (const agent of agents) {
    if (!agent.hidden && agent.mode !== 'subagent') continue
    if (agent.id !== '') excluded.add(agent.id)
    if (agent.name !== '') excluded.add(agent.name)
  }
  return excluded
}

export function matchesWildcard(value: string, pattern: string): boolean {
  const text = value.toLowerCase()
  const glob = pattern.toLowerCase()
  let textIndex = 0
  let patternIndex = 0
  let starIndex = -1
  let matchIndex = 0
  while (textIndex < text.length) {
    if (patternIndex < glob.length && glob[patternIndex] === text[textIndex]) {
      textIndex += 1
      patternIndex += 1
    } else if (patternIndex < glob.length && glob[patternIndex] === '*') {
      starIndex = patternIndex
      matchIndex = textIndex
      patternIndex += 1
    } else if (starIndex !== -1) {
      patternIndex = starIndex + 1
      matchIndex += 1
      textIndex = matchIndex
    } else {
      return false
    }
  }
  while (patternIndex < glob.length && glob[patternIndex] === '*') patternIndex += 1
  return patternIndex === glob.length
}

export function parsePopupFilterPatterns(raw: string): string[] {
  const seen = new Set<string>()
  const patterns: string[] = []
  for (const entry of raw.split(/[,\n]/)) {
    const pattern = entry.trim()
    if (pattern === '') continue
    const key = pattern.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    patterns.push(pattern)
  }
  return patterns
}

export interface AutomatedSessionMatchOptions {
  excludedAgentIds?: ReadonlySet<string>
  filters?: BackgroundSessionPopupFilters
}

export function isAutomatedBackgroundSession(
  session: Pick<SessionInfo, 'agent' | 'title' | 'metadata'>,
  options?: AutomatedSessionMatchOptions,
): boolean {
  if (
    session.agent !== undefined &&
    session.agent !== '' &&
    options?.excludedAgentIds?.has(session.agent)
  ) {
    return true
  }
  if (
    session.title !== undefined &&
    session.title.trimStart().startsWith(WALKTHROUGH_TITLE_PREFIX)
  ) {
    return true
  }
  if (
    session.metadata &&
    (session.metadata.automation !== undefined || session.metadata.unattended === true)
  ) {
    return true
  }
  const filters = options?.filters
  if (filters?.titlePrefixes && session.title !== undefined) {
    const trimmedTitle = session.title.trimStart()
    for (const raw of filters.titlePrefixes) {
      const pattern = raw.trim()
      if (pattern === '') continue
      if (
        pattern.includes('*')
          ? matchesWildcard(trimmedTitle, pattern)
          : trimmedTitle.toLowerCase().startsWith(pattern.toLowerCase())
      ) {
        return true
      }
    }
  }
  if (filters?.agents && session.agent !== undefined && session.agent !== '') {
    for (const raw of filters.agents) {
      const pattern = raw.trim()
      if (pattern === '') continue
      if (matchesWildcard(session.agent, pattern)) return true
    }
  }
  if (filters?.metadataKeys && session.metadata) {
    const keys = Object.keys(session.metadata)
    for (const raw of filters.metadataKeys) {
      const pattern = raw.trim()
      if (pattern === '') continue
      const lower = pattern.toLowerCase()
      if (
        keys.some((key) =>
          pattern.includes('*')
            ? matchesWildcard(key, pattern)
            : pattern.endsWith('.')
              ? key.toLowerCase().startsWith(lower)
              : key.toLowerCase() === lower,
        )
      ) {
        return true
      }
    }
  }
  return false
}

type PermissionItem = {
  kind: 'permission'
  key: string
  id: string
  sessionID: string
  rootID: string
  serverId: string
  permission: PendingPermission
  moreCount: number
}

type FormItem = {
  kind: 'form'
  key: string
  id: string
  sessionID: string
  rootID: string
  serverId: string
  form: PendingForm
  moreCount: number
}

type FinishedItem = {
  kind: 'finished'
  key: string
  id: string
  sessionID: string
  rootID: string
  serverId: string
  error?: string
  moreCount: number
}

export type BackgroundPopupItem = PermissionItem | FormItem | FinishedItem

export interface BackgroundPopupQueueDeps {
  isEnabled: () => boolean
  isViewed: (sessionID: string, rootID: string) => boolean
  isMuted: (serverId: string, rootID: string) => boolean
  resolveRootSessionId: (sessionID: string) => string
  getActiveRootSessionIds: () => ReadonlySet<string>
  isSurfaceReady: () => boolean
  canNotifyBlocked: () => boolean
  onChange: (activeItem: BackgroundPopupItem | null, queuedReadyCount: number) => void
  onNotifyBlocked: (item: BackgroundPopupItem) => void
  quietMs?: number
  intervalMs?: number
  now?: () => number
}

export interface BackgroundPopupQueue {
  syncPending: (permissions: readonly PendingPermission[], forms: readonly PendingForm[]) => void
  onExecutionStarted: (sessionID: string) => void
  onExecutionFinished: (sessionID: string, serverId: string, error?: string) => void
  onExecutionInterrupted: (sessionID: string) => void
  onSessionDeleted: (sessionID: string) => void
  refresh: () => void
  dismissActive: () => void
  completeActive: (key: string) => void
  openNow: (key: string) => void
  getActive: () => BackgroundPopupItem | null
  dispose: () => void
}

interface QueueEntry {
  item: BackgroundPopupItem
  quietSince?: number
  ready: boolean
  toasted: boolean
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'radio',
  'submit',
  'reset',
  'file',
  'image',
  'range',
  'color',
])

export function resolveRootSessionIdFromParents(
  sessionID: string,
  parents: ReadonlyMap<string, string | null>,
): string {
  const visited = new Set<string>()
  let current = sessionID
  while (!visited.has(current)) {
    visited.add(current)
    const parent = parents.get(current)
    if (parent === null || parent === undefined) return current
    current = parent
  }
  return current
}

export interface ActiveRootSessionIdsInput {
  statuses: ReadonlyMap<string, { type: string }>
  runningShells: ReadonlyMap<string, { sessionID: string }>
  pendingPermissionSessionIDs: readonly string[]
  pendingFormSessionIDs: readonly string[]
  parents: ReadonlyMap<string, string | null>
}

export function collectActiveRootSessionIds(input: ActiveRootSessionIdsInput): Set<string> {
  const { statuses, runningShells, pendingPermissionSessionIDs, pendingFormSessionIDs, parents } =
    input
  const rootCache = new Map<string, string>()

  function getRoot(sessionID: string): string {
    const cached = rootCache.get(sessionID)
    if (cached !== undefined) return cached
    const visited = new Set<string>()
    const path: string[] = []
    let current = sessionID
    while (!visited.has(current)) {
      const known = rootCache.get(current)
      if (known !== undefined) {
        for (const id of path) rootCache.set(id, known)
        return known
      }
      visited.add(current)
      path.push(current)
      const parent = parents.get(current)
      if (parent === null || parent === undefined) {
        for (const id of path) rootCache.set(id, current)
        return current
      }
      current = parent
    }
    const cycleStart = path.indexOf(current)
    for (let index = 0; index < cycleStart; index += 1) {
      rootCache.set(path[index], current)
    }
    for (let index = cycleStart; index < path.length; index += 1) {
      rootCache.set(path[index], path[index])
    }
    return current
  }

  const activeRoots = new Set<string>()
  for (const [sessionID, status] of statuses) {
    if (status.type !== 'idle') activeRoots.add(getRoot(sessionID))
  }
  for (const shell of runningShells.values()) {
    activeRoots.add(getRoot(shell.sessionID))
  }
  for (const sessionID of pendingPermissionSessionIDs) {
    activeRoots.add(getRoot(sessionID))
  }
  for (const sessionID of pendingFormSessionIDs) {
    activeRoots.add(getRoot(sessionID))
  }
  return activeRoots
}

export interface PopupSurfaceReadyOptions {
  doc?: Document
  isMobile?: boolean
  voiceActive?: boolean
}

export function isPopupSurfaceReady(options: PopupSurfaceReadyOptions = {}): boolean {
  if (options.voiceActive === true) return false
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!doc) return true
  if (doc.visibilityState === 'hidden') return false
  const activeElement = doc.activeElement
  if (activeElement instanceof HTMLTextAreaElement) {
    if (options.isMobile === true || activeElement.value.trim() !== '') return false
  } else if (activeElement instanceof HTMLInputElement) {
    if (!NON_TEXT_INPUT_TYPES.has(activeElement.type)) {
      if (options.isMobile === true || activeElement.value.trim() !== '') return false
    }
  } else if (activeElement instanceof HTMLElement && activeElement.isContentEditable) {
    if (options.isMobile === true || (activeElement.textContent ?? '').trim() !== '') return false
  }
  if (
    doc.querySelector(
      '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])',
    ) !== null
  ) {
    return false
  }
  if (
    doc.querySelector(
      '[data-testid="floating-voice-orb"], [data-testid="dictation-scope-bar"]',
    ) !== null
  ) {
    return false
  }
  return true
}

function sameActive(a: BackgroundPopupItem | null, b: BackgroundPopupItem | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.kind !== b.kind) return false
  if (
    a.key !== b.key ||
    a.id !== b.id ||
    a.sessionID !== b.sessionID ||
    a.rootID !== b.rootID ||
    a.serverId !== b.serverId ||
    a.moreCount !== b.moreCount
  ) {
    return false
  }
  if (a.kind === 'permission' && b.kind === 'permission') {
    return a.permission === b.permission
  }
  if (a.kind === 'form' && b.kind === 'form') {
    return a.form === b.form
  }
  if (a.kind === 'finished' && b.kind === 'finished') {
    return a.error === b.error
  }
  return false
}

export function createBackgroundSessionPopupQueue(
  deps: BackgroundPopupQueueDeps,
): BackgroundPopupQueue {
  const quietMs = deps.quietMs ?? 1500
  const intervalMs = deps.intervalMs ?? 500
  const now = deps.now ?? (() => Date.now())

  const queue = new Map<string, QueueEntry>()
  const finishedKeysByRoot = new Map<string, Set<string>>()
  let activeItem: BackgroundPopupItem | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let disposed = false
  let lastActive: BackgroundPopupItem | null = null
  let lastReadyCount = 0
  const dismissed = new Set<string>()
  const deletedSessions = new Set<string>()
  const latestPermissions = new Map<string, PendingPermission>()
  const latestForms = new Map<string, PendingForm>()

  function addFinishedKey(rootID: string, key: string): void {
    let keys = finishedKeysByRoot.get(rootID)
    if (!keys) {
      keys = new Set()
      finishedKeysByRoot.set(rootID, keys)
    }
    keys.add(key)
  }

  function removeFinishedKey(rootID: string, key: string): void {
    const keys = finishedKeysByRoot.get(rootID)
    if (!keys) return
    keys.delete(key)
    if (keys.size === 0) finishedKeysByRoot.delete(rootID)
  }

  function addEntry(entry: QueueEntry): void {
    const key = entry.item.key
    if (queue.has(key)) deleteEntry(key)
    queue.set(key, entry)
    if (entry.item.kind === 'finished') addFinishedKey(entry.item.rootID, key)
  }

  function deleteEntry(key: string): QueueEntry | undefined {
    const entry = queue.get(key)
    if (!entry) return undefined
    queue.delete(key)
    if (entry.item.kind === 'finished') removeFinishedKey(entry.item.rootID, key)
    return entry
  }

  function clearQueue(): void {
    queue.clear()
    finishedKeysByRoot.clear()
  }

  function isReady(entry: QueueEntry): boolean {
    return entry.item.kind !== 'finished' || entry.ready
  }

  function countReadyInQueue(): number {
    let count = 0
    for (const entry of queue.values()) {
      if (isReady(entry)) count += 1
    }
    return count
  }

  function isEligible(item: BackgroundPopupItem): boolean {
    if (!deps.isEnabled()) return false
    if (deps.isViewed(item.sessionID, item.rootID)) return false
    if (deps.isMuted(item.serverId, item.rootID)) return false
    if (item.kind === 'permission') {
      return !dismissed.has(item.key) && latestPermissions.has(item.id)
    }
    if (item.kind === 'form') {
      return !dismissed.has(item.key) && latestForms.has(item.id)
    }
    return true
  }

  function startTimer(): void {
    if (timer !== null) return
    timer = setInterval(() => {
      refresh()
    }, intervalMs)
  }

  function stopTimer(): void {
    if (timer === null) return
    clearInterval(timer)
    timer = null
  }

  function emitCurrent(): void {
    const readyCount = countReadyInQueue()
    if (sameActive(lastActive, activeItem) && lastReadyCount === readyCount) return
    lastActive = activeItem
    lastReadyCount = readyCount
    deps.onChange(activeItem, readyCount)
  }

  function refreshRoot(item: BackgroundPopupItem): BackgroundPopupItem {
    const rootID = deps.resolveRootSessionId(item.sessionID)
    if (rootID === item.rootID) return item
    if (item.kind === 'finished') {
      return {
        ...item,
        rootID,
        id: item.id === item.rootID ? rootID : item.id,
        key: `finished:${item.serverId}:${rootID}`,
      }
    }
    return { ...item, rootID }
  }

  function refreshStoredPermission(item: PermissionItem): PermissionItem {
    const latest = latestPermissions.get(item.id)
    if (!latest || latest === item.permission) return item
    return { ...item, permission: latest }
  }

  function refreshStoredForm(item: FormItem): FormItem {
    const latest = latestForms.get(item.id)
    if (!latest || latest === item.form) return item
    return { ...item, form: latest }
  }

  function refreshStoredItem(item: BackgroundPopupItem): BackgroundPopupItem {
    if (item.kind === 'permission') return refreshStoredPermission(item)
    if (item.kind === 'form') return refreshStoredForm(item)
    return item
  }

  function isItemListed(item: BackgroundPopupItem): boolean {
    if (item.kind === 'permission') return latestPermissions.has(item.id)
    if (item.kind === 'form') return latestForms.has(item.id)
    return true
  }

  function selectReady(): QueueEntry | undefined {
    let readyFinished: QueueEntry | undefined
    for (const entry of queue.values()) {
      if (entry.item.kind !== 'finished') return entry
      if (readyFinished === undefined && entry.ready) readyFinished = entry
    }
    return readyFinished
  }

  function syncPending(
    permissions: readonly PendingPermission[],
    forms: readonly PendingForm[],
  ): void {
    if (disposed) return
    latestPermissions.clear()
    for (const permission of permissions) latestPermissions.set(permission.id, permission)
    latestForms.clear()
    for (const form of forms) latestForms.set(form.id, form)

    for (const key of [...dismissed]) {
      if (key.startsWith('permission:')) {
        const id = key.slice('permission:'.length)
        if (!latestPermissions.has(id)) dismissed.delete(key)
      } else if (key.startsWith('form:')) {
        const id = key.slice('form:'.length)
        if (!latestForms.has(id)) dismissed.delete(key)
      }
    }

    for (const entry of queue.values()) {
      entry.item = refreshStoredItem(entry.item)
    }
    if (activeItem) activeItem = refreshStoredItem(activeItem)

    const enqueue = (item: BackgroundPopupItem) => {
      if (!isEligible(item)) return
      if (activeItem?.key === item.key) return
      if (queue.has(item.key)) return
      addEntry({ item, quietSince: undefined, ready: true, toasted: false })
    }

    for (const permission of permissions) {
      const rootID = deps.resolveRootSessionId(permission.sessionID)
      enqueue({
        kind: 'permission',
        key: `permission:${permission.id}`,
        id: permission.id,
        sessionID: permission.sessionID,
        rootID,
        serverId: permission.serverId,
        permission,
        moreCount: 0,
      })
    }

    for (const form of forms) {
      const rootID = deps.resolveRootSessionId(form.sessionID)
      enqueue({
        kind: 'form',
        key: `form:${form.id}`,
        id: form.id,
        sessionID: form.sessionID,
        rootID,
        serverId: form.serverId,
        form,
        moreCount: 0,
      })
    }

    refresh()
  }

  function onExecutionStarted(sessionID: string): void {
    if (disposed) return
    const rootID = deps.resolveRootSessionId(sessionID)
    const keys = finishedKeysByRoot.get(rootID)
    if (!keys) return
    for (const key of [...keys]) {
      const entry = queue.get(key)
      if (!entry || entry.item.kind !== 'finished') continue
      if (entry.item.rootID !== rootID) continue
      entry.quietSince = undefined
      entry.ready = false
      if (sessionID === rootID && entry.item.error !== undefined) {
        entry.item = {
          kind: 'finished',
          key: entry.item.key,
          id: entry.item.id,
          sessionID: entry.item.sessionID,
          rootID: entry.item.rootID,
          serverId: entry.item.serverId,
          moreCount: entry.item.moreCount,
        }
      }
    }
  }

  function onExecutionFinished(sessionID: string, serverId: string, error?: string): void {
    if (disposed) return
    if (deletedSessions.has(sessionID)) return
    const rootID = deps.resolveRootSessionId(sessionID)
    if (sessionID !== rootID) return
    if (!deps.isEnabled()) return
    if (deps.isViewed(rootID, rootID)) return
    if (deps.isMuted(serverId, rootID)) return

    const key = `finished:${serverId}:${rootID}`
    const existingEntry = queue.get(key)
    const existing = existingEntry?.item.kind === 'finished' ? existingEntry : undefined

    const buildFinished = (moreCount: number): FinishedItem => {
      const finished: FinishedItem = {
        kind: 'finished',
        key,
        id: rootID,
        sessionID: rootID,
        rootID,
        serverId,
        moreCount,
      }
      if (error !== undefined) finished.error = error
      return finished
    }

    if (existing) {
      existing.item = buildFinished(existing.item.moreCount)
      existing.quietSince = undefined
      existing.ready = false
      existing.toasted = false
    } else {
      addEntry({
        item: buildFinished(0),
        quietSince: undefined,
        ready: false,
        toasted: false,
      })
    }

    startTimer()
    refresh()
  }

  function onExecutionInterrupted(sessionID: string): void {
    if (disposed) return
    const rootID = deps.resolveRootSessionId(sessionID)
    if (sessionID !== rootID) return
    const keys = finishedKeysByRoot.get(rootID)
    if (!keys || keys.size === 0) return
    const key = keys.values().next().value
    if (key === undefined) return
    deleteEntry(key)
    refresh()
  }

  function onSessionDeleted(sessionID: string): void {
    if (disposed) return
    deletedSessions.add(sessionID)
    for (const [key, entry] of [...queue.entries()]) {
      if (entry.item.sessionID !== sessionID && entry.item.rootID !== sessionID) continue
      deleteEntry(key)
    }
    let activeCleared = false
    if (
      activeItem &&
      (activeItem.sessionID === sessionID || activeItem.rootID === sessionID)
    ) {
      activeItem = null
      activeCleared = true
    }
    if (activeCleared) emitCurrent()
    refresh()
  }

  function refresh(): void {
    if (disposed) return
    if (!deps.isEnabled()) {
      clearQueue()
      activeItem = null
      stopTimer()
      emitCurrent()
      return
    }

    for (const [key, entry] of [...queue.entries()]) {
      const next = refreshRoot(entry.item)
      if (next === entry.item) continue
      if (next.key !== key) {
        deleteEntry(key)
        entry.item = next
        addEntry(entry)
      } else {
        entry.item = next
      }
    }
    if (activeItem) activeItem = refreshRoot(activeItem)

    if (activeItem) {
      const viewed = deps.isViewed(activeItem.sessionID, activeItem.rootID)
      const unlisted = !isItemListed(activeItem)
      if (viewed || unlisted) {
        activeItem = null
      }
    }

    for (const [key, entry] of [...queue.entries()]) {
      if (!isEligible(entry.item)) deleteEntry(key)
    }

    const activeRoots =
      finishedKeysByRoot.size > 0 ? deps.getActiveRootSessionIds() : undefined

    for (const entry of queue.values()) {
      if (entry.item.kind !== 'finished') continue
      if (activeRoots?.has(entry.item.rootID)) {
        entry.quietSince = undefined
        entry.ready = false
      } else if (entry.quietSince === undefined) {
        entry.quietSince = now()
        entry.ready = false
      } else if (now() - entry.quietSince >= quietMs) {
        entry.ready = true
      }
    }

    if (queue.size > 0) startTimer()
    else stopTimer()

    if (!activeItem) {
      const candidate = selectReady()
      if (candidate) {
        if (deps.isSurfaceReady()) {
          deleteEntry(candidate.item.key)
          activeItem = {
            ...candidate.item,
            moreCount: countReadyInQueue(),
          }
          if (queue.size === 0) stopTimer()
        } else if (deps.canNotifyBlocked()) {
          for (const entry of queue.values()) {
            if (!isReady(entry) || entry.toasted) continue
            entry.toasted = true
            deps.onNotifyBlocked(entry.item)
          }
        }
      }
    }

    if (activeItem) {
      const moreCount = countReadyInQueue()
      if (activeItem.moreCount !== moreCount) {
        activeItem = { ...activeItem, moreCount }
      }
    }

    emitCurrent()
  }

  function dismissActive(): void {
    if (disposed || !activeItem) return
    if (activeItem.kind === 'permission' || activeItem.kind === 'form') {
      dismissed.add(activeItem.key)
    }
    activeItem = null
    emitCurrent()
    refresh()
  }

  function completeActive(key: string): void {
    if (disposed || !activeItem || activeItem.key !== key) return
    activeItem = null
    emitCurrent()
    refresh()
  }

  function openNow(key: string): void {
    if (disposed || !deps.isEnabled()) return
    if (activeItem) return
    const entry = queue.get(key)
    if (!entry) return
    if (!isEligible(entry.item)) return
    deleteEntry(key)
    activeItem = {
      ...entry.item,
      moreCount: countReadyInQueue(),
    }
    if (queue.size === 0) stopTimer()
    emitCurrent()
  }

  function getActive(): BackgroundPopupItem | null {
    return activeItem
  }

  function dispose(): void {
    disposed = true
    stopTimer()
    clearQueue()
    deletedSessions.clear()
    activeItem = null
  }

  return {
    syncPending,
    onExecutionStarted,
    onExecutionFinished,
    onExecutionInterrupted,
    onSessionDeleted,
    refresh,
    dismissActive,
    completeActive,
    openNow,
    getActive,
    dispose,
  }
}
