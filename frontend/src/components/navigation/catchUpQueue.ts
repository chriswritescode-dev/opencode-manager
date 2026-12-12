import type { FormInfo, PermissionRequest } from '@opencode-manager/shared/opencode'
import type { UnreadScheduleRun } from '@/api/schedules'

export interface CatchUpSession {
  sessionId: string
  title: string
  path: string
  activityAt: number
  projectName?: string
  directory?: string
}

export type CatchUpCard =
  | { kind: 'permission'; permission: PermissionRequest; pendingCount: number }
  | { kind: 'form'; form: FormInfo; pendingCount: number }
  | { kind: 'report'; run: UnreadScheduleRun }
  | { kind: 'session'; session: CatchUpSession }

export interface CatchUpQueueInput {
  permission: PermissionRequest | null
  permissionCount: number
  form: FormInfo | null
  formCount: number
  unreadReports: readonly UnreadScheduleRun[]
  unreadSessions: readonly CatchUpSession[]
}

export function buildCatchUpQueue({
  permission,
  permissionCount,
  form,
  formCount,
  unreadReports,
  unreadSessions,
}: CatchUpQueueInput): CatchUpCard[] {
  const cards: CatchUpCard[] = []
  if (permission) cards.push({ kind: 'permission', permission, pendingCount: permissionCount })
  if (form) cards.push({ kind: 'form', form, pendingCount: formCount })
  for (const run of unreadReports) cards.push({ kind: 'report', run })
  const sessions = [...unreadSessions].sort((left, right) => right.activityAt - left.activityAt)
  for (const session of sessions) cards.push({ kind: 'session', session })
  return cards
}
