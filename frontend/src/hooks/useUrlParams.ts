import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import { z } from 'zod'
import { JsonObjectSchema, type JsonObject, type JsonValue } from '@opencode-manager/shared/utils'

type UrlHistoryMode = 'push' | 'replace'

const URL_PARAM_HISTORY_KEY = 'urlParamHistory'

const previousSearchStateSchema = z.object({ previousSearch: z.string() })

interface UseUrlParamsReturn {
  search: string
  searchParams: URLSearchParams
  updateParams: (updater: (params: URLSearchParams) => void, mode?: UrlHistoryMode) => void
  closePushedParams: (updater: (params: URLSearchParams) => void) => void
}

interface SplitSearch {
  search: string
  locationSearch: string
}

interface ReplaceNavigateOptions {
  replace: true
  state?: JsonValue
}

interface PendingUrlUpdate {
  search: string
  state: JsonValue
  canPopHistory: boolean
}

const pendingByLocation = new WeakMap<Location, PendingUrlUpdate>()
const pendingListeners = new Set<() => void>()

function subscribePending(listener: () => void): () => void {
  pendingListeners.add(listener)
  return () => {
    pendingListeners.delete(listener)
  }
}

function setPendingForLocation(location: Location, next: PendingUrlUpdate): void {
  pendingByLocation.set(location, next)
  pendingListeners.forEach((listener) => listener())
}

function splitSearch(params: URLSearchParams): SplitSearch {
  const search = params.toString()
  return { search, locationSearch: search ? `?${search}` : '' }
}

function withPreviousSearch(state: JsonValue | undefined, previousSearch: string): JsonObject {
  const parsedBase = JsonObjectSchema.safeParse(state)
  const history: JsonObject = { previousSearch }
  const next: JsonObject = parsedBase.success ? { ...parsedBase.data } : {}
  next[URL_PARAM_HISTORY_KEY] = history
  return next
}

function replaceOptions(state: JsonValue | undefined): ReplaceNavigateOptions {
  return state === null || state === undefined ? { replace: true } : { replace: true, state }
}

function readPreviousSearch(state: JsonValue | undefined): string | null {
  const stateObject = JsonObjectSchema.safeParse(state)
  if (!stateObject.success) return null
  const entry = previousSearchStateSchema.safeParse(stateObject.data[URL_PARAM_HISTORY_KEY])
  return entry.success ? entry.data.previousSearch : null
}

export function useUrlParams(): UseUrlParamsReturn {
  const navigate = useNavigate()
  const location = useLocation()
  const locationRef = useRef(location)

  useLayoutEffect(() => {
    locationRef.current = location
  }, [location])

  const getPendingSnapshot = useCallback(() => pendingByLocation.get(location), [location])
  const pending = useSyncExternalStore(subscribePending, getPendingSnapshot)
  const effectiveSearch = pending ? pending.search : location.search
  const searchParams = useMemo(() => new URLSearchParams(effectiveSearch), [effectiveSearch])

  const updateParams = useCallback(
    (updater: (params: URLSearchParams) => void, mode: UrlHistoryMode = 'replace') => {
      const loc = locationRef.current
      const currentPending = pendingByLocation.get(loc)
      const previousSearch = currentPending ? currentPending.search : loc.search
      const baseState = currentPending ? currentPending.state : loc.state
      const previousCanPop = currentPending
        ? currentPending.canPopHistory
        : readPreviousSearch(loc.state) !== null
      const params = new URLSearchParams(previousSearch)
      updater(params)
      const { search, locationSearch } = splitSearch(params)
      if (locationSearch === previousSearch) return

      if (mode === 'push') {
        const nextPushState = withPreviousSearch(baseState, previousSearch)
        setPendingForLocation(loc, { search: locationSearch, state: baseState, canPopHistory: false })
        navigate({ search }, { state: nextPushState })
        return
      }

      setPendingForLocation(loc, { search: locationSearch, state: baseState, canPopHistory: previousCanPop })
      navigate({ search }, replaceOptions(baseState))
    },
    [navigate],
  )

  const closePushedParams = useCallback(
    (updater: (params: URLSearchParams) => void) => {
      const loc = locationRef.current
      const currentPending = pendingByLocation.get(loc)
      const currentSearch = currentPending ? currentPending.search : loc.search
      const baseState = currentPending ? currentPending.state : loc.state
      const canPopHistory = currentPending
        ? currentPending.canPopHistory
        : readPreviousSearch(loc.state) !== null
      const params = new URLSearchParams(currentSearch)
      updater(params)
      const { search, locationSearch } = splitSearch(params)
      if (locationSearch === currentSearch) return

      const previousSearch = canPopHistory ? readPreviousSearch(baseState) : null
      if (previousSearch !== null) {
        setPendingForLocation(loc, { search: previousSearch, state: null, canPopHistory: false })
        navigate(-1)
        return
      }

      setPendingForLocation(loc, { search: locationSearch, state: baseState, canPopHistory: false })
      navigate({ search }, replaceOptions(baseState))
    },
    [navigate],
  )

  return { search: effectiveSearch, searchParams, updateParams, closePushedParams }
}
