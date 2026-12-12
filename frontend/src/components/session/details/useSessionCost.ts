import { useQuery } from '@tanstack/react-query'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import { listSessionPage } from '@/api/opencode'
import { serverScopedKey } from '@/lib/serverScope'

const MAX_DESCENDANT_DEPTH = 3
const PAGE_LIMIT = 100
const STALE_TIME_MS = 30_000

const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatSessionCost(cost: number): string {
  return usdFormatter.format(cost)
}

async function collectSessionCost(session: SessionInfo, serverId: string | undefined): Promise<number> {
  let total = session.cost
  let parentIDs = [session.id]

  for (let depth = 0; depth < MAX_DESCENDANT_DEPTH && parentIDs.length > 0; depth += 1) {
    const pages = await Promise.all(
      parentIDs.map((parentID) => listSessionPage({ parentID, limit: PAGE_LIMIT }, serverId)),
    )
    const childIDs: string[] = []
    for (const page of pages) {
      for (const child of page.items) {
        total += child.cost
        childIDs.push(child.id)
      }
    }
    parentIDs = childIDs
  }

  return total
}

export function useSessionCost(
  session: SessionInfo | undefined,
  serverId: string | undefined,
  enabled = true,
) {
  const query = useQuery({
    queryKey: serverScopedKey(['opencode', 'session-cost', session?.id ?? ''], serverId),
    queryFn: async () => {
      if (!session) return 0
      return collectSessionCost(session, serverId)
    },
    enabled: enabled && Boolean(session),
    staleTime: STALE_TIME_MS,
  })

  return { cost: query.data, isLoading: query.isLoading, isError: query.isError }
}
