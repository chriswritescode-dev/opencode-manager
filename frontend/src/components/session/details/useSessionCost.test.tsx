import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import { renderWithProviders } from '@/test/render'
import { makeSession } from '@/test/fixtures/api'
import type { FetchRoute, RecordedFetchRequest } from '@/test/fetchFake'
import { formatSessionCost, useSessionCost } from './useSessionCost'

const SESSION_PATH = '/api/opencode/api/session'

const hookProviders = {
  auth: false,
  theme: false,
  tts: false,
} as const

const root = makeSession({ id: 'ses_root', cost: 0.1 })
const childA = makeSession({ id: 'ses_a', parentID: 'ses_root', cost: 0.05 })
const childB = makeSession({ id: 'ses_b', parentID: 'ses_root', cost: 0.02 })

const childrenByParent = new Map<string, SessionInfo[]>([['ses_root', [childA, childB]]])

function sessionListRoute(): FetchRoute {
  return {
    method: 'GET',
    path: SESSION_PATH,
    respond: (request: RecordedFetchRequest) => {
      const parentID = request.searchParams.get('parentID') ?? ''
      return { json: { data: childrenByParent.get(parentID) ?? [], cursor: {} } }
    },
  }
}

function CostProbe({ session }: { session: SessionInfo }) {
  const { cost } = useSessionCost(session, undefined, true)
  return <span>{cost === undefined ? 'loading' : formatSessionCost(cost)}</span>
}

describe('useSessionCost', () => {
  it('adds the root session cost and its descendants to three levels', async () => {
    renderWithProviders(<CostProbe session={root} />, {
      ...hookProviders,
      fetchRoutes: [sessionListRoute()],
    })

    expect(await screen.findByText('$0.17')).toBeInTheDocument()
  })
})
