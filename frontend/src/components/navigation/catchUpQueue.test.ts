import { describe, expect, it } from 'vitest'
import type { FormInfo, PermissionRequest } from '@opencode-manager/shared/opencode'
import type { UnreadScheduleRun } from '@/api/schedules'
import { makeScheduleRunWithContext } from '@/test/fixtures/api'
import { buildCatchUpQueue, type CatchUpSession } from './catchUpQueue'

const permission: PermissionRequest = {
  id: 'perm-1',
  sessionID: 's-1',
  action: 'shell',
  resources: ['npm test'],
  metadata: {},
}

const form: FormInfo = {
  id: 'form-1',
  sessionID: 's-1',
  title: 'Continue',
  fields: [],
}

function report(id: number): UnreadScheduleRun {
  return { ...makeScheduleRunWithContext({ id }), preview: null }
}

function session(sessionId: string, activityAt: number): CatchUpSession {
  return {
    sessionId,
    title: `Session ${sessionId}`,
    path: `/repos/1/sessions/${sessionId}`,
    activityAt,
  }
}

describe('buildCatchUpQueue', () => {
  it('orders the current permission, the current form, reports and unread sessions newest first', () => {
    const queue = buildCatchUpQueue({
      permission,
      permissionCount: 2,
      form,
      formCount: 1,
      unreadReports: [report(7), report(8)],
      unreadSessions: [session('older', 1000), session('newer', 5000)],
    })

    expect(queue.map((card) => card.kind)).toEqual([
      'permission',
      'form',
      'report',
      'report',
      'session',
      'session',
    ])
    expect(queue[0]).toEqual({ kind: 'permission', permission, pendingCount: 2 })
    expect(queue[1]).toEqual({ kind: 'form', form, pendingCount: 1 })
    expect(queue[2]).toEqual({ kind: 'report', run: report(7) })
    expect(queue[4]).toEqual({ kind: 'session', session: session('newer', 5000) })
    expect(queue[5]).toEqual({ kind: 'session', session: session('older', 1000) })
  })

  it('sorts unread sessions without mutating the input list', () => {
    const unreadSessions = [session('a', 1000), session('b', 3000), session('c', 2000)]

    const queue = buildCatchUpQueue({
      permission: null,
      permissionCount: 0,
      form: null,
      formCount: 0,
      unreadReports: [],
      unreadSessions,
    })

    expect(queue.map((card) => (card.kind === 'session' ? card.session.sessionId : card.kind))).toEqual([
      'b',
      'c',
      'a',
    ])
    expect(unreadSessions.map((entry) => entry.sessionId)).toEqual(['a', 'b', 'c'])
  })

  it.each([
    { permission: null, form: null, sessions: 0, kinds: [] },
    { permission, form: null, sessions: 0, kinds: ['permission'] },
    { permission: null, form, sessions: 0, kinds: ['form'] },
    { permission: null, form: null, sessions: 2, kinds: ['session', 'session'] },
  ])('builds only the cards that are waiting: %o', ({ permission: currentPermission, form: currentForm, sessions, kinds }) => {
    const queue = buildCatchUpQueue({
      permission: currentPermission,
      permissionCount: currentPermission ? 1 : 0,
      form: currentForm,
      formCount: currentForm ? 1 : 0,
      unreadReports: [],
      unreadSessions: Array.from({ length: sessions }, (_, index) => session(`s-${index}`, index)),
    })

    expect(queue.map((card) => card.kind)).toEqual(kinds)
  })
})
