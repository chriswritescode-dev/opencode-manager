import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, dehydrate, hydrate, type Query, type QueryCacheNotifyEvent } from '@tanstack/react-query'
import type { JsonValue } from '@opencode-manager/shared/utils'
import type { PersistedClient } from '@tanstack/react-query-persist-client'
import { SESSION_PINS_QUERY_KEY } from '@/hooks/useSessionPins'
import {
  PERSISTED_CACHE_MAX_AGE_MS,
  PERSISTED_QUERY_RULES,
  PERSIST_THROTTLE_MS,
  QUERY_CACHE_STORAGE_KEY,
  applyPersistedQueryDefaults,
  capInfiniteQueryPages,
  createBusterGuardedPersister,
  createDropOldestHalfRetryer,
  createQueryCachePersister,
  isPersistedQueryKey,
  queryCacheBuster,
  serializePersistedClient,
  shouldPersistCacheEvent,
  shouldPersistQuery,
  type QueryCachePersister,
} from './queryPersistence'

type DehydratedQuery = PersistedClient['clientState']['queries'][number]
type UpdatedCacheEvent = Extract<QueryCacheNotifyEvent, { type: 'updated' }>
type CacheUpdateAction = UpdatedCacheEvent['action']

function buildQuery(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  status: 'pending' | 'success' | 'error' = 'success',
): Query {
  const query = queryClient
    .getQueryCache()
    .build<unknown, Error, unknown, readonly unknown[]>(queryClient, {
      queryKey,
      queryFn: async () => null,
    })

  if (status === 'success') {
    query.setState({ status: 'success', data: { ok: true }, fetchStatus: 'idle' })
  } else if (status === 'error') {
    query.setState({ status: 'error', error: new Error('boom'), fetchStatus: 'idle' })
  }

  return query
}

function createStorage() {
  const store = new Map<string, string>()
  return {
    store,
    storage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    },
  }
}

function buildPersistedClient(clientState: PersistedClient['clientState']): PersistedClient {
  return { buster: 'http://localhost|user-1', timestamp: Date.now(), clientState }
}

const clients: QueryClient[] = []
const dehydrationSource = new QueryClient()

function buildDehydratedQuery(
  queryKey: readonly unknown[],
  dataUpdatedAt: number,
  data: JsonValue = { id: `${queryKey[0]}` },
): DehydratedQuery {
  const query = dehydrationSource
    .getQueryCache()
    .build(dehydrationSource, { queryKey, queryFn: async () => data })
  query.setState({ status: 'success', data, dataUpdatedAt, fetchStatus: 'idle' })
  const [dehydrated] = dehydrate(dehydrationSource, {
    shouldDehydrateQuery: (candidate) => candidate === query,
  }).queries
  if (!dehydrated) throw new Error('dehydration produced no query')
  return dehydrated
}

function createClient(): QueryClient {
  const client = new QueryClient()
  clients.push(client)
  return client
}

async function persistAndRestore(client: QueryClient, storage: ReturnType<typeof createStorage>['storage']) {
  vi.useFakeTimers()
  const persister = createQueryCachePersister(storage)
  void persister.persistClient(buildPersistedClient(dehydrate(client)))
  await vi.advanceTimersByTimeAsync(1000)
  vi.useRealTimers()

  const restoredClient = createClient()
  const persisted = await persister.restoreClient()
  if (persisted) hydrate(restoredClient, persisted.clientState)
  return restoredClient
}

afterEach(() => {
  vi.useRealTimers()
  for (const client of clients.splice(0)) client.clear()
})

describe('isPersistedQueryKey', () => {
  it.each([
    ['repo list', ['repos']],
    ['session pins', ['session-pins']],
    ['linked servers', ['opencode-servers']],
    ['session list', ['opencode', 'sessions', '/work/repo', { search: '' }]],
    ['session search', ['opencode', 'sessions', '/work/repo', { search: 'fix login' }]],
    ['single session', ['opencode', 'session', 'ses_1', '/work/repo']],
    ['active work', ['opencode', 'active-work-sessions', 'srv_remote']],
    ['remote projects', ['opencode', 'projects', 'srv_remote']],
    ['vcs info', ['opencode', 'vcs', '/work/repo', 'srv_remote', 'info']],
  ])('allows the %s key', (_label, queryKey) => {
    expect(isPersistedQueryKey(queryKey)).toBe(true)
  })

  it.each([
    ['repo git status', ['reposGitStatus', [1, 2]]],
    ['settings', ['settings', 'user-1']],
    ['provider integrations', ['provider-integrations']],
    ['provider auth methods', ['provider-auth-methods']],
    ['passkeys', ['passkeys']],
    ['schedules', ['schedules', '/work/repo']],
    ['all schedules', ['all-schedules']],
    ['repo schedules', ['repo-schedules', 1]],
    ['transcript', ['opencode', 'transcript', 'ses_1']],
    ['providers', ['opencode', 'providers', '/work/repo']],
    ['commands', ['opencode', 'commands', '/work/repo']],
    ['agents', ['opencode', 'agents', '/work/repo']],
    ['config', ['opencode', 'config', 'model', '/work/repo']],
    ['pending actions', ['opencode', 'pending-actions', 'ses_1', '/work/repo']],
    ['shells', ['opencode', 'shells', '/work/repo']],
    ['session reconciliation', ['opencode', 'session-reconcile', 'ses_1']],
    ['vcs status', ['opencode', 'vcs', '/work/repo', 'status']],
    ['vcs diff', ['opencode', 'vcs', '/work/repo', 'diff', 'branch']],
    ['repo detail', ['repo', 1]],
    ['server health', ['health']],
  ])('rejects the %s key', (_label, queryKey) => {
    expect(isPersistedQueryKey(queryKey)).toBe(false)
  })

  it('rejects an empty or non-string key', () => {
    expect(isPersistedQueryKey([])).toBe(false)
    expect(isPersistedQueryKey([42])).toBe(false)
  })
})

describe('shouldPersistQuery', () => {
  it('persists a successful query under an allowlisted rule', () => {
    const queryClient = createClient()

    expect(shouldPersistQuery(buildQuery(queryClient, ['repos']))).toBe(true)
    expect(shouldPersistQuery(buildQuery(queryClient, ['opencode', 'sessions', '/work/repo']))).toBe(true)
  })

  it('rejects a non-success query even under an allowlisted rule', () => {
    const queryClient = createClient()

    expect(shouldPersistQuery(buildQuery(queryClient, ['repos'], 'pending'))).toBe(false)
    expect(shouldPersistQuery(buildQuery(queryClient, ['repos'], 'error'))).toBe(false)
  })

  it('rejects a successful query whose data root carries secrets', () => {
    const queryClient = createClient()

    expect(shouldPersistQuery(buildQuery(queryClient, ['settings', 'user-1']))).toBe(false)
    expect(shouldPersistQuery(buildQuery(queryClient, ['provider-integrations']))).toBe(false)
    expect(shouldPersistQuery(buildQuery(queryClient, ['passkeys']))).toBe(false)
  })

  it('persists only the unfiltered session list', () => {
    const queryClient = createClient()
    const listKey = ['opencode', 'sessions', '/work/repo', { search: '', limit: 25 }]

    expect(shouldPersistQuery(buildQuery(queryClient, listKey))).toBe(true)
    expect(
      shouldPersistQuery(buildQuery(queryClient, ['opencode', 'sessions', '/work/repo', { search: 'login' }])),
    ).toBe(false)
    expect(
      shouldPersistQuery(buildQuery(queryClient, ['opencode', 'sessions', '/work/repo', { search: '  ' }])),
    ).toBe(true)
  })
})

describe('PERSISTED_QUERY_RULES', () => {
  it('covers exactly the list and roster roots', () => {
    expect(PERSISTED_QUERY_RULES.map((rule) => rule.prefix)).toEqual([
      ['repos'],
      ['session-pins'],
      ['opencode-servers'],
      ['opencode', 'sessions'],
      ['opencode', 'session'],
      ['opencode', 'active-work-sessions'],
      ['opencode', 'projects'],
      ['opencode', 'vcs'],
    ])
  })

  it('never names a secret-bearing or transcript root', () => {
    const roots = PERSISTED_QUERY_RULES.map((rule) => rule.prefix.join('.'))
    const excluded = [
      'settings',
      'provider-integrations',
      'provider-auth-methods',
      'passkeys',
      'schedules',
      'all-schedules',
      'reposGitStatus',
      'opencode.transcript',
      'opencode.providers',
      'opencode.config',
    ]

    for (const root of excluded) expect(roots).not.toContain(root)
  })

  it('builds the session-pin and active-work rules from the shared keys', () => {
    expect(PERSISTED_QUERY_RULES.map((rule) => rule.prefix)).toContainEqual([...SESSION_PINS_QUERY_KEY])
    expect(PERSISTED_QUERY_RULES.map((rule) => rule.prefix)).toContainEqual([
      'opencode',
      'active-work-sessions',
    ])
  })

  it('marks the rules that cannot use a prefix gcTime default', () => {
    const rulesWithoutPrefixDefault = PERSISTED_QUERY_RULES.filter(
      (rule) => rule.lastSegment !== undefined || rule.gcTimeInQueryOptions,
    )

    expect(rulesWithoutPrefixDefault.map((rule) => rule.prefix)).toEqual([
      ['opencode', 'sessions'],
      ['opencode', 'vcs'],
    ])
  })
})

describe('queryCacheBuster', () => {
  it('scopes the buster to the origin and the user id', () => {
    expect(queryCacheBuster('user-1')).toBe('http://localhost|user-1')
    expect(queryCacheBuster('user-2')).not.toBe(queryCacheBuster('user-1'))
  })
})

const allowlistedFixtures = [
  {
    label: 'repo list',
    queryKey: ['repos'],
    data: [
      {
        id: 1,
        name: 'app',
        localPath: '/work/app',
        fullPath: '/work/app',
        defaultBranch: 'main',
        cloneStatus: 'ready',
        clonedAt: 1_700_000_000_000,
        lastAccessedAt: 1_700_000_100_000,
        isLocal: true,
      },
    ],
  },
  {
    label: 'session pins',
    queryKey: [...SESSION_PINS_QUERY_KEY],
    data: [{ sessionId: 'ses_1', directory: '/work/repo', serverId: 'local', pinnedAt: 1_700_000_000_000 }],
  },
  {
    label: 'linked servers',
    queryKey: ['opencode-servers'],
    data: [
      {
        id: 'srv_kitchen',
        name: 'Kitchen',
        baseUrl: 'https://kitchen.example.com',
        username: 'opencode',
        enabled: true,
        hasPassword: true,
        createdAt: 1,
        updatedAt: 2,
      },
    ],
  },
  {
    label: 'session list',
    queryKey: ['opencode', 'sessions', '/work/repo', { search: '', limit: 25 }],
    data: {
      pages: [
        {
          items: [
            {
              id: 'ses_1',
              projectID: 'prj_1',
              title: 'Fix login',
              time: { created: 1_700_000_000_000, updated: 1_700_000_100_000 },
              location: { directory: '/work/repo' },
              cost: 0.02,
              tokens: { input: 10, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
            },
          ],
          nextParam: { mode: 'all', cursor: 'cursor-1' },
        },
      ],
      pageParams: [null],
    },
  },
  {
    label: 'single session',
    queryKey: ['opencode', 'session', 'ses_1', '/work/repo'],
    data: {
      id: 'ses_1',
      projectID: 'prj_1',
      title: 'Fix login',
      time: { created: 1_700_000_000_000, updated: 1_700_000_100_000, archived: 1_700_000_200_000 },
      location: { directory: '/work/repo' },
      cost: 0.02,
      tokens: { input: 10, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  },
  {
    label: 'active work',
    queryKey: ['opencode', 'active-work-sessions', 'srv_kitchen'],
    data: [
      {
        id: 'ses_2',
        projectID: 'prj_1',
        title: 'Review diff',
        time: { created: 1_700_000_000_000, updated: 1_700_000_100_000 },
        location: { directory: '/work/repo' },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    ],
  },
  {
    label: 'remote projects',
    queryKey: ['opencode', 'projects', 'srv_kitchen'],
    data: [
      {
        id: 'prj_1',
        name: 'app',
        canonical: '/work/app',
        vcs: 'git',
        time: { created: 1_700_000_000_000, updated: 1_700_000_100_000, active: 1_700_000_200_000 },
        sandboxes: [{ id: 'sbx_1', directory: '/work/app', created: 1_700_000_000_000 }],
      },
    ],
  },
  {
    label: 'vcs info',
    queryKey: ['opencode', 'vcs', '/work/app', 'srv_kitchen', 'info'],
    data: { branch: 'main', default_branch: 'main', root: '/work/app' },
  },
] as const

describe('persisted query round trip', () => {
  it.each(allowlistedFixtures)('restores the $label data unchanged', async ({ queryKey, data }) => {
    const sourceClient = createClient()
    sourceClient.setQueryData(queryKey, data)
    const { storage } = createStorage()

    const restoredClient = await persistAndRestore(sourceClient, storage)

    expect(restoredClient.getQueryData(queryKey)).toEqual(data)
  })

  it('loses repository git status data, which is why it is not allowlisted', async () => {
    const sourceClient = createClient()
    sourceClient.setQueryData(['reposGitStatus', [1]], new Map([[1, { hasChanges: true }]]))
    const { storage } = createStorage()

    const restoredClient = await persistAndRestore(sourceClient, storage)

    expect(restoredClient.getQueryData(['reposGitStatus', [1]])).toEqual({})
  })
})

describe('capInfiniteQueryPages', () => {
  it('keeps only the first page and its page param of every infinite query', () => {
    const clientState = {
      mutations: [],
      queries: [
        buildDehydratedQuery(['repos'], 1),
        buildDehydratedQuery(['opencode', 'sessions', '/work/repo'], 2, {
          pages: [{ items: ['a'] }, { items: ['b'] }, { items: ['c'] }],
          pageParams: [null, 'c2', 'c3'],
        }),
      ],
    }

    const capped = capInfiniteQueryPages(clientState)

    expect(capped.queries[0].state.data).toEqual({ id: 'repos' })
    expect(capped.queries[1].state.data).toEqual({
      pages: [{ items: ['a'] }],
      pageParams: [null],
    })
    expect(clientState.queries[1].state.data).toMatchObject({
      pages: [{ items: ['a'] }, { items: ['b'] }, { items: ['c'] }],
    })
  })

  it('caps the infinite query before the persister writes it', async () => {
    const sourceClient = createClient()
    sourceClient.setQueryData(['opencode', 'sessions', '/work/repo', { search: '' }], {
      pages: [{ items: ['a'] }, { items: ['b'] }],
      pageParams: [undefined, 'c2'],
    })
    const { storage, store } = createStorage()

    const restoredClient = await persistAndRestore(sourceClient, storage)

    const stored = JSON.parse(store.get(QUERY_CACHE_STORAGE_KEY) ?? '{}')
    expect(stored.clientState.queries[0].state.data).toEqual({
      pages: [{ items: ['a'] }],
      pageParams: [null],
    })
    expect(restoredClient.getQueryData(['opencode', 'sessions', '/work/repo', { search: '' }])).toEqual({
      pages: [{ items: ['a'] }],
      pageParams: [null],
    })
  })

  it('leaves plain list data alone', () => {
    const persistedClient = buildPersistedClient({ mutations: [], queries: [buildDehydratedQuery(['repos'], 1)] })

    expect(serializePersistedClient(persistedClient)).toBe(JSON.stringify(persistedClient))
  })
})

describe('createDropOldestHalfRetryer', () => {
  it('drops the oldest half of the queries on the first pass', () => {
    const retryer = createDropOldestHalfRetryer()
    const queries = [4, 1, 3, 2].map((age) => buildDehydratedQuery([`query-${age}`], age))

    const retried = retryer({
      persistedClient: buildPersistedClient({ mutations: [], queries }),
      error: new Error('QuotaExceededError'),
      errorCount: 1,
    })

    expect(retried?.clientState.queries.map((query) => query.state.dataUpdatedAt)).toEqual([4, 3])
  })

  it('keeps halving the remaining queries on later passes of the same save', () => {
    const retryer = createDropOldestHalfRetryer()
    const queries = [1, 2, 3, 4].map((age) => buildDehydratedQuery([`query-${age}`], age))
    const props = {
      persistedClient: buildPersistedClient({ mutations: [], queries }),
      error: new Error('QuotaExceededError'),
      errorCount: 1,
    }

    const first = retryer(props)
    const second = retryer({ ...props, persistedClient: first!, errorCount: 2 })
    const third = retryer({ ...props, persistedClient: second!, errorCount: 3 })
    const fourth = retryer({ ...props, persistedClient: third!, errorCount: 4 })

    expect(first?.clientState.queries.map((query) => query.state.dataUpdatedAt)).toEqual([3, 4])
    expect(second?.clientState.queries.map((query) => query.state.dataUpdatedAt)).toEqual([4])
    expect(third?.clientState.queries).toEqual([])
    expect(fourth).toBeUndefined()
  })

  it('sorts once per save and starts over for the next save', () => {
    const retryer = createDropOldestHalfRetryer()
    retryer({
      persistedClient: buildPersistedClient({ mutations: [], queries: [buildDehydratedQuery(['a'], 5)] }),
      error: new Error('QuotaExceededError'),
      errorCount: 1,
    })

    const nextSave = [buildDehydratedQuery(['b'], 9), buildDehydratedQuery(['c'], 1)]

    const retried = retryer({
      persistedClient: buildPersistedClient({ mutations: [], queries: nextSave }),
      error: new Error('QuotaExceededError'),
      errorCount: 1,
    })

    expect(retried?.clientState.queries.map((query) => query.queryKey)).toEqual([['b']])
  })
})

describe('createQueryCachePersister', () => {
  it('writes the dehydrated cache under the fixed storage key after the throttle', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    const persister = createQueryCachePersister(storage)

    void persister.persistClient({
      buster: 'http://localhost|user-1',
      timestamp: Date.now(),
      clientState: { mutations: [], queries: [] },
    })
    await vi.advanceTimersByTimeAsync(1000)

    expect([...store.keys()]).toEqual([QUERY_CACHE_STORAGE_KEY])
    expect(JSON.parse(store.get(QUERY_CACHE_STORAGE_KEY) ?? '')).toMatchObject({
      buster: 'http://localhost|user-1',
      clientState: { queries: [] },
    })
  })

  it('reports whether a cache is already stored', () => {
    const { store, storage } = createStorage()
    const persister = createQueryCachePersister(storage)

    expect(persister.hasPersistedClient()).toBe(false)
    store.set(QUERY_CACHE_STORAGE_KEY, '{}')
    expect(persister.hasPersistedClient()).toBe(true)
  })

  it('reports no stored cache when the storage read throws', () => {
    const persister = createQueryCachePersister({
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {},
      removeItem: () => {},
    })

    expect(persister.hasPersistedClient()).toBe(false)
  })

  it('falls back to no storage when reading localStorage throws', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('denied', 'SecurityError')
      },
    })

    try {
      const persister = createQueryCachePersister(undefined)

      expect(() =>
        persister.persistClient(buildPersistedClient({ mutations: [], queries: [] })),
      ).not.toThrow()
      expect(persister.hasPersistedClient()).toBe(false)
    } finally {
      if (originalDescriptor) Object.defineProperty(window, 'localStorage', originalDescriptor)
    }
  })

  it('still writes after dropping the oldest half when the quota rejects a save', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    let rejections = 1
    const persister = createQueryCachePersister({
      ...storage,
      setItem: (key: string, value: string) => {
        if (rejections > 0) {
          rejections -= 1
          throw new Error('QuotaExceededError')
        }
        store.set(key, value)
      },
    })

    void persister.persistClient({
      buster: 'http://localhost|user-1',
      timestamp: Date.now(),
      clientState: {
        mutations: [],
        queries: [buildDehydratedQuery(['repos'], 1, [])],
      },
    })
    await vi.advanceTimersByTimeAsync(1000)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(true)
  })

  it('writes a pending throttled client synchronously on flush', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    let writes = 0
    const persister = createQueryCachePersister({
      ...storage,
      setItem: (key: string, value: string) => {
        writes += 1
        storage.setItem(key, value)
      },
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)

    persister.flush?.()

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(true)
    expect(writes).toBe(1)
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS * 2)
    expect(writes).toBe(1)
  })

  it('cancels a pending throttled write on removeClient', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    const persister = createQueryCachePersister(storage)

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    persister.removeClient()
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS * 2)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)
  })
})

describe('applyPersistedQueryDefaults', () => {
  it('raises gcTime only for the allowlisted rules that use a prefix default', () => {
    const queryClient = createClient()
    applyPersistedQueryDefaults(queryClient)

    for (const rule of PERSISTED_QUERY_RULES) {
      const gcTime = queryClient.getQueryDefaults(rule.prefix).gcTime
      const usesPrefixDefault = rule.lastSegment === undefined && !rule.gcTimeInQueryOptions
      expect(gcTime).toBe(usesPrefixDefault ? PERSISTED_CACHE_MAX_AGE_MS : undefined)
    }

    expect(queryClient.getQueryDefaults(['settings', 'user-1']).gcTime).toBeUndefined()
    expect(queryClient.getQueryDefaults(['opencode', 'transcript', 'ses_1']).gcTime).toBeUndefined()
    expect(queryClient.getDefaultOptions().queries?.gcTime).toBeUndefined()
    expect(PERSISTED_CACHE_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000)
  })

  it('leaves the paged session list and vcs info to their own query options', () => {
    const queryClient = createClient()
    applyPersistedQueryDefaults(queryClient)

    expect(queryClient.getQueryDefaults(['opencode', 'sessions']).gcTime).toBeUndefined()
    expect(queryClient.getQueryDefaults(['opencode', 'vcs']).gcTime).toBeUndefined()
    expect(queryClient.defaultQueryOptions({ queryKey: ['opencode', 'sessions', '/work/repo'] }).gcTime)
      .toBeUndefined()
  })
})

describe('persister teardown', () => {
  it('removes only the persisted cache key', () => {
    const { store, storage } = createStorage()
    store.set(QUERY_CACHE_STORAGE_KEY, '{}')
    store.set('ocm.auth.user', '{}')

    createQueryCachePersister(storage).removeClient()

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)
    expect(store.has('ocm.auth.user')).toBe(true)
  })
})

describe('shouldPersistCacheEvent', () => {
  const queryClient = createClient()

  function updateEvent(
    queryKey: readonly unknown[],
    action: CacheUpdateAction,
  ): QueryCacheNotifyEvent {
    return {
      type: 'updated',
      query: buildQuery(queryClient, queryKey),
      action,
    }
  }

  it('reports an allowlisted query that was added', () => {
    expect(shouldPersistCacheEvent({ type: 'added', query: buildQuery(queryClient, ['repos']) })).toBe(true)
    expect(
      shouldPersistCacheEvent({ type: 'added', query: buildQuery(queryClient, ['opencode', 'transcript', 'ses_1']) }),
    ).toBe(false)
  })

  it('reports an allowlisted query that was removed', () => {
    expect(shouldPersistCacheEvent({ type: 'removed', query: buildQuery(queryClient, ['repos']) })).toBe(true)
    expect(
      shouldPersistCacheEvent({ type: 'removed', query: buildQuery(queryClient, ['opencode', 'transcript', 'ses_1']) }),
    ).toBe(false)
  })

  const persistableActions: Array<{ label: string; action: CacheUpdateAction }> = [
    { label: 'success', action: { type: 'success', data: null } },
    { label: 'error', action: { type: 'error', error: new Error('boom') } },
    { label: 'failed', action: { type: 'failed', failureCount: 1, error: new Error('boom') } },
    { label: 'invalidate', action: { type: 'invalidate' } },
  ]

  it.each(persistableActions)('reports an allowlisted query updated on $label', ({ action }) => {
    expect(shouldPersistCacheEvent(updateEvent(['repos'], action))).toBe(true)
  })

  const fetchStatusActions: Array<{ label: string; action: CacheUpdateAction }> = [
    { label: 'fetch', action: { type: 'fetch' } },
    { label: 'pause', action: { type: 'pause' } },
    { label: 'continue', action: { type: 'continue' } },
  ]

  it.each(fetchStatusActions)('ignores a $label action, which only moves the fetch status', ({ action }) => {
    expect(shouldPersistCacheEvent(updateEvent(['repos'], action))).toBe(false)
  })

  it('ignores a transcript update, which streams once per frame', () => {
    expect(
      shouldPersistCacheEvent(updateEvent(['opencode', 'transcript', 'ses_1'], { type: 'success', data: null })),
    ).toBe(false)
  })

  it('ignores observer-only events', () => {
    expect(
      shouldPersistCacheEvent({
        type: 'observerResultsUpdated',
        query: buildQuery(queryClient, ['repos']),
      }),
    ).toBe(false)
  })
})


describe('createBusterGuardedPersister', () => {
  function createBasePersister(
    storage: ReturnType<typeof createStorage>['storage'],
  ): QueryCachePersister {
    return createQueryCachePersister(storage, 0)
  }

  it('writes the pending client once the throttle elapses', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    const persister = createBusterGuardedPersister({
      persister: createBasePersister(storage),
      readBuster: () => 'http://localhost|user-1',
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS)
    await vi.advanceTimersByTimeAsync(1)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(true)
  })

  it('coalesces the saves inside one throttle window into the last one', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    const persister = createBusterGuardedPersister({
      persister: createBasePersister(storage),
      readBuster: () => 'http://localhost|user-1',
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    void persister.persistClient(
      buildPersistedClient({ mutations: [], queries: [buildDehydratedQuery(['repos'], 1)] }),
    )
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS)
    await vi.advanceTimersByTimeAsync(1)

    const persisted = JSON.parse(store.get(QUERY_CACHE_STORAGE_KEY) ?? '{}')
    expect(persisted.clientState.queries).toHaveLength(1)
  })

  it('drops a save whose buster is no longer active when the throttle elapses', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    let buster: string | null = 'http://localhost|user-1'
    const persister = createBusterGuardedPersister({
      persister: createBasePersister(storage),
      readBuster: () => buster,
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    buster = null
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS)
    await vi.advanceTimersByTimeAsync(1)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)
  })

  it('drops a save queued for the previous account after the user changes', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    let buster: string | null = 'http://localhost|user-1'
    const persister = createBusterGuardedPersister({
      persister: createBasePersister(storage),
      readBuster: () => buster,
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    buster = 'http://localhost|user-2'
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS)
    await vi.advanceTimersByTimeAsync(1)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)
  })

  it('forgets the pending save on removeClient', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    const persister = createBusterGuardedPersister({
      persister: createBasePersister(storage),
      readBuster: () => 'http://localhost|user-1',
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    persister.removeClient()
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS)
    await vi.advanceTimersByTimeAsync(1)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)
  })

  it('flushes a default-throttled wrapped persister synchronously', () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    const persister = createBusterGuardedPersister({
      persister: createQueryCachePersister(storage),
      readBuster: () => 'http://localhost|user-1',
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)

    persister.flush?.()

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(true)
  })

  it('drops the pending save on flush when the buster changes', async () => {
    vi.useFakeTimers()
    const { store, storage } = createStorage()
    let buster: string | null = 'http://localhost|user-1'
    const persister = createBusterGuardedPersister({
      persister: createQueryCachePersister(storage),
      readBuster: () => buster,
    })

    void persister.persistClient(buildPersistedClient({ mutations: [], queries: [] }))
    buster = 'http://localhost|user-2'
    persister.flush?.()
    await vi.advanceTimersByTimeAsync(PERSIST_THROTTLE_MS * 2)

    expect(store.has(QUERY_CACHE_STORAGE_KEY)).toBe(false)
  })

  it('reports whether a cache is stored through the wrapped persister', () => {
    const { store, storage } = createStorage()
    const persister = createBusterGuardedPersister({
      persister: createBasePersister(storage),
      readBuster: () => 'http://localhost|user-1',
    })

    expect(persister.hasPersistedClient()).toBe(false)
    store.set(QUERY_CACHE_STORAGE_KEY, '{}')
    expect(persister.hasPersistedClient()).toBe(true)
  })
})
