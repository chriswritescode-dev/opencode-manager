import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import type { CreateScheduleJobRequest, ScheduleRunStatus, ScheduleRunWorktreesMode, UpdateScheduleJobRequest } from '@opencode-manager/shared/types'
import {
  cancelRepoScheduleRun,
  cancelServerScheduleRun,
  clearRepoScheduleRuns,
  clearServerScheduleRuns,
  createRepoSchedule,
  createServerSchedule,
  deleteRepoSchedule,
  deleteRepoScheduleRun,
  deleteServerSchedule,
  deleteServerScheduleRun,
  getRepoSchedule,
  getRepoScheduleRun,
  getServerSchedule,
  getServerScheduleRun,
  listAllScheduleRuns,
  listAllSchedules,
  listRepoScheduleRuns,
  listServerScheduleRuns,
  listScheduleWorktrees,
  listUnreadScheduleRuns,
  markAllScheduleRunsViewed,
  markScheduleRunViewed,
  removeScheduleWorktrees,
  runRepoSchedule,
  runServerSchedule,
  updateRepoSchedule,
  updateServerSchedule,
} from '@/api/schedules'
import { showToast } from '@/lib/toast'
import type { ListAllRunsParams } from '@/api/schedules'

export const UNREAD_SCHEDULE_RUNS_QUERY_KEY = ['schedule-runs-unread'] as const

export type ScheduleTargetRef =
  | { kind: 'repo'; repoId: number }
  | { kind: 'server'; serverId: string }

function scheduleErrorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

interface ScheduleMutationConfig<TData, TVariables> {
  mutationFn: (variables: TVariables) => Promise<TData>
  onSuccess: (queryClient: QueryClient, data: TData, variables: TVariables) => void
  errorLabel?: string
}

interface ScheduleMutationOptions<TData, TVariables> {
  mutationFn: (variables: TVariables) => Promise<TData>
  onSuccess: (data: TData, variables: TVariables) => void
  onError?: (error: Error) => void
}

function useScheduleMutation<TData, TVariables = void>({
  mutationFn,
  onSuccess,
  errorLabel,
}: ScheduleMutationConfig<TData, TVariables>) {
  const queryClient = useQueryClient()
  const options: ScheduleMutationOptions<TData, TVariables> = {
    mutationFn,
    onSuccess: (data, variables) => onSuccess(queryClient, data, variables),
  }

  if (errorLabel) {
    options.onError = (error: Error) => {
      showToast.error(`Failed to ${errorLabel}: ${scheduleErrorMessage(error)}`)
    }
  }

  return useMutation(options)
}

function invalidateScheduleQueries(queryClient: ReturnType<typeof useQueryClient>): void {
  queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
  queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
  queryClient.invalidateQueries({ queryKey: ['repo-schedules'] })
  queryClient.invalidateQueries({ queryKey: ['repo-schedule'] })
  queryClient.invalidateQueries({ queryKey: ['repo-schedule-runs'] })
  queryClient.invalidateQueries({ queryKey: ['server-schedule'] })
  queryClient.invalidateQueries({ queryKey: ['server-schedule-runs'] })
  queryClient.invalidateQueries({ queryKey: ['schedule-run-detail'] })
}

export function useAllSchedules() {
  return useQuery({
    queryKey: ['all-schedules'],
    queryFn: async () => {
      const response = await listAllSchedules()
      return response.jobs
    },
    refetchInterval: 10000,
  })
}

export function useAllScheduleRuns(params: ListAllRunsParams, enabled: boolean = true) {
  return useQuery({
    queryKey: ['all-schedule-runs', params],
    queryFn: async () => {
      const response = await listAllScheduleRuns(params)
      return response.runs
    },
    enabled,
    refetchInterval: 5000,
  })
}

export function useUnreadScheduleRuns() {
  return useQuery({
    queryKey: UNREAD_SCHEDULE_RUNS_QUERY_KEY,
    queryFn: () => listUnreadScheduleRuns(),
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
  })
}

export function useMarkScheduleRunViewed() {
  return useScheduleMutation({
    mutationFn: (runId: number) => markScheduleRunViewed(runId),
    onSuccess: (queryClient) => {
      queryClient.invalidateQueries({ queryKey: UNREAD_SCHEDULE_RUNS_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
    },
  })
}

export function useMarkAllScheduleRunsViewed(options?: { silent?: boolean }) {
  return useScheduleMutation({
    mutationFn: () => markAllScheduleRunsViewed(),
    onSuccess: (queryClient) => {
      queryClient.invalidateQueries({ queryKey: UNREAD_SCHEDULE_RUNS_QUERY_KEY })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
      if (!options?.silent) showToast.success('All reports marked as read')
    },
  })
}

export function useRepoSchedule(repoId: number | undefined, jobId: number | null) {
  return useQuery({
    queryKey: ['repo-schedule', repoId, jobId],
    queryFn: async () => {
      const response = await getRepoSchedule(repoId!, jobId!)
      return response.job
    },
    enabled: repoId !== undefined && jobId !== null,
    refetchInterval: jobId !== null ? 5000 : false,
  })
}

export function useRepoScheduleRuns(repoId: number | undefined, jobId: number | null, limit: number = 20) {
  return useQuery({
    queryKey: ['repo-schedule-runs', repoId, jobId, limit],
    queryFn: async () => {
      const response = await listRepoScheduleRuns(repoId!, jobId!, limit)
      return response.runs
    },
    enabled: repoId !== undefined && jobId !== null,
    refetchInterval: jobId !== null ? 5000 : false,
  })
}

export function useCreateRepoSchedule() {
  return useScheduleMutation({
    mutationFn: async ({ repoId, data }: { repoId: number; data: CreateScheduleJobRequest }) => {
      const response = await createRepoSchedule(repoId, data)
      return response.job
    },
    onSuccess: (queryClient, _data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedules', variables.repoId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule created')
    },
    errorLabel: 'create schedule',
  })
}

export function useUpdateRepoSchedule() {
  return useScheduleMutation({
    mutationFn: async ({ repoId, jobId, data }: { repoId: number; jobId: number; data: UpdateScheduleJobRequest }) => {
      const response = await updateRepoSchedule(repoId, jobId, data)
      return response.job
    },
    onSuccess: (queryClient, _data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedules', variables.repoId] })
      queryClient.invalidateQueries({ queryKey: ['repo-schedule', variables.repoId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule updated')
    },
    errorLabel: 'update schedule',
  })
}

export function useDeleteRepoSchedule() {
  return useScheduleMutation({
    mutationFn: ({ repoId, jobId }: { repoId: number; jobId: number }) => {
      return deleteRepoSchedule(repoId, jobId)
    },
    onSuccess: (queryClient, _data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedules', variables.repoId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule deleted')
    },
    errorLabel: 'delete schedule',
  })
}

export function useRunRepoSchedule() {
  return useScheduleMutation({
    mutationFn: async ({ repoId, jobId }: { repoId: number; jobId: number }) => {
      const response = await runRepoSchedule(repoId, jobId)
      return response.run
    },
    onSuccess: (queryClient, run, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedules', variables.repoId] })
      queryClient.invalidateQueries({ queryKey: ['repo-schedule-runs', variables.repoId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['repo-schedule', variables.repoId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success(run.status === 'running' ? 'Schedule started' : 'Schedule run completed')
    },
    errorLabel: 'run schedule',
  })
}

export function useCancelRepoScheduleRun() {
  return useScheduleMutation({
    mutationFn: async ({ repoId, jobId, runId }: { repoId: number; jobId: number; runId: number }) => {
      const response = await cancelRepoScheduleRun(repoId, jobId, runId)
      return response.run
    },
    onSuccess: (queryClient, run, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedules', variables.repoId] })
      queryClient.invalidateQueries({ queryKey: ['repo-schedule-runs', variables.repoId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['repo-schedule', variables.repoId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule run cancelled')
    },
    errorLabel: 'cancel schedule run',
  })
}

export function useClearRepoScheduleRuns() {
  return useScheduleMutation({
    mutationFn: async ({ repoId, jobId, worktrees }: { repoId: number; jobId: number; worktrees?: ScheduleRunWorktreesMode }) => {
      return clearRepoScheduleRuns(repoId, jobId, worktrees)
    },
    onSuccess: (queryClient, result, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedule-runs', variables.repoId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
      queryClient.invalidateQueries({ queryKey: ['schedule-worktrees', variables.repoId, variables.jobId] })
      showToast.success(result.cleared > 0 ? `Cleared ${result.cleared} run${result.cleared === 1 ? '' : 's'}` : 'No runs to clear')
    },
    errorLabel: 'clear run history',
  })
}

export function useDeleteRepoScheduleRun() {
  return useScheduleMutation({
    mutationFn: ({ repoId, jobId, runId, worktrees }: { repoId: number; jobId: number; runId: number; worktrees?: ScheduleRunWorktreesMode }) => {
      return deleteRepoScheduleRun(repoId, jobId, runId, worktrees)
    },
    onSuccess: (queryClient, _data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['repo-schedule-runs', variables.repoId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
      queryClient.invalidateQueries({ queryKey: ['schedule-worktrees', variables.repoId, variables.jobId] })
      showToast.success('Run deleted')
    },
    errorLabel: 'delete run',
  })
}

export function useScheduleWorktrees(repoId: number | undefined, jobId: number | null) {
  return useQuery({
    queryKey: ['schedule-worktrees', repoId, jobId],
    queryFn: async () => {
      const response = await listScheduleWorktrees(repoId!, jobId!)
      return response.worktrees
    },
    enabled: repoId !== undefined && jobId !== null,
    refetchInterval: jobId !== null ? 10000 : false,
  })
}

export function useRemoveScheduleWorktrees() {
  return useScheduleMutation({
    mutationFn: ({ repoId, jobId, worktreePath }: { repoId: number; jobId: number; worktreePath?: string }) => {
      return removeScheduleWorktrees(repoId, jobId, worktreePath ? { worktreePath } : {})
    },
    onSuccess: (queryClient, result, variables) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-worktrees', variables.repoId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['repo-schedule-runs', variables.repoId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      queryClient.invalidateQueries({ queryKey: ['repo', 'siblings'] })
      showToast.success(`Removed ${result.removed} worktree${result.removed === 1 ? '' : 's'}`)
    },
    errorLabel: 'remove worktree',
  })
}

export function useServerSchedule(serverId: string | undefined, jobId: number | null) {
  return useQuery({
    queryKey: ['server-schedule', serverId, jobId],
    queryFn: async () => (await getServerSchedule(serverId!, jobId!)).job,
    enabled: Boolean(serverId) && jobId !== null,
    refetchInterval: jobId !== null ? 5000 : false,
  })
}

export function useServerScheduleRuns(serverId: string | undefined, jobId: number | null, limit: number = 20) {
  return useQuery({
    queryKey: ['server-schedule-runs', serverId, jobId, limit],
    queryFn: async () => (await listServerScheduleRuns(serverId!, jobId!, limit)).runs,
    enabled: Boolean(serverId) && jobId !== null,
    refetchInterval: jobId !== null ? 5000 : false,
  })
}

export function useScheduleRunDetail(run: { repoId: number | null; serverId?: string; jobId: number; id: number; status?: ScheduleRunStatus } | null) {
  const serverId = run && run.repoId === null ? run.serverId : undefined
  return useQuery({
    queryKey: ['schedule-run-detail', run?.repoId ?? null, serverId ?? null, run?.jobId ?? null, run?.id ?? null],
    queryFn: async () => {
      if (!run) return null
      if (run.repoId === null) {
        if (!run.serverId) return null
        return (await getServerScheduleRun(run.serverId, run.jobId, run.id)).run
      }
      return (await getRepoScheduleRun(run.repoId, run.jobId, run.id)).run
    },
    enabled: run !== null && (run.repoId !== null || Boolean(run.serverId)),
    refetchInterval: (query) => {
      if (run === null) return false
      const status = query.state.data?.status ?? run.status
      return status !== 'completed' && status !== 'failed' && status !== 'cancelled' ? 5000 : false
    },
  })
}

export function useCreateServerSchedule(serverId: string) {
  return useScheduleMutation({
    mutationFn: async (data: CreateScheduleJobRequest) => (await createServerSchedule(serverId, data)).job,
    onSuccess: (queryClient) => {
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule created')
    },
    errorLabel: 'create schedule',
  })
}

export function useUpdateServerSchedule(serverId: string) {
  return useScheduleMutation({
    mutationFn: async ({ jobId, data }: { jobId: number; data: UpdateScheduleJobRequest }) =>
      (await updateServerSchedule(serverId, jobId, data)).job,
    onSuccess: (queryClient, _data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['server-schedule', serverId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule updated')
    },
    errorLabel: 'update schedule',
  })
}

export function useDeleteServerSchedule(serverId: string) {
  return useScheduleMutation({
    mutationFn: (jobId: number) => deleteServerSchedule(serverId, jobId),
    onSuccess: (queryClient) => {
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule deleted')
    },
    errorLabel: 'delete schedule',
  })
}

export function useRunServerSchedule(serverId: string) {
  return useScheduleMutation({
    mutationFn: async (jobId: number) => (await runServerSchedule(serverId, jobId)).run,
    onSuccess: (queryClient, run) => {
      queryClient.invalidateQueries({ queryKey: ['server-schedule-runs', serverId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['server-schedule', serverId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success(run.status === 'running' ? 'Schedule started' : 'Schedule run completed')
    },
    errorLabel: 'run schedule',
  })
}

export function useCancelServerScheduleRun(serverId: string) {
  return useScheduleMutation({
    mutationFn: async ({ jobId, runId }: { jobId: number; runId: number }) =>
      (await cancelServerScheduleRun(serverId, jobId, runId)).run,
    onSuccess: (queryClient, run) => {
      queryClient.invalidateQueries({ queryKey: ['server-schedule-runs', serverId, run.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedules'] })
      showToast.success('Schedule run cancelled')
    },
    errorLabel: 'cancel schedule run',
  })
}

export function useClearServerScheduleRuns(serverId: string) {
  return useScheduleMutation({
    mutationFn: (jobId: number) => clearServerScheduleRuns(serverId, jobId),
    onSuccess: (queryClient, result, jobId) => {
      queryClient.invalidateQueries({ queryKey: ['server-schedule-runs', serverId, jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
      showToast.success(result.cleared > 0 ? `Cleared ${result.cleared} run${result.cleared === 1 ? '' : 's'}` : 'No runs to clear')
    },
    errorLabel: 'clear run history',
  })
}

export function useDeleteServerScheduleRun(serverId: string) {
  return useScheduleMutation({
    mutationFn: ({ jobId, runId }: { jobId: number; runId: number }) => deleteServerScheduleRun(serverId, jobId, runId),
    onSuccess: (queryClient, _data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['server-schedule-runs', serverId, variables.jobId] })
      queryClient.invalidateQueries({ queryKey: ['all-schedule-runs'] })
      showToast.success('Run deleted')
    },
    errorLabel: 'delete run',
  })
}

export function useUpdateScheduleTarget() {
  return useScheduleMutation({
    mutationFn: async ({ target, jobId, data }: { target: ScheduleTargetRef; jobId: number; data: UpdateScheduleJobRequest }) => {
      const response = target.kind === 'repo'
        ? await updateRepoSchedule(target.repoId, jobId, data)
        : await updateServerSchedule(target.serverId, jobId, data)
      return response.job
    },
    onSuccess: (queryClient) => {
      invalidateScheduleQueries(queryClient)
      showToast.success('Schedule updated')
    },
    errorLabel: 'update schedule',
  })
}

export function useDeleteScheduleTarget() {
  return useScheduleMutation({
    mutationFn: async ({ target, jobId }: { target: ScheduleTargetRef; jobId: number }) => {
      if (target.kind === 'repo') {
        await deleteRepoSchedule(target.repoId, jobId)
        return
      }
      await deleteServerSchedule(target.serverId, jobId)
    },
    onSuccess: (queryClient) => {
      invalidateScheduleQueries(queryClient)
      showToast.success('Schedule deleted')
    },
    errorLabel: 'delete schedule',
  })
}

export function useRunScheduleTarget() {
  return useScheduleMutation({
    mutationFn: async ({ target, jobId }: { target: ScheduleTargetRef; jobId: number }) => {
      const response = target.kind === 'repo'
        ? await runRepoSchedule(target.repoId, jobId)
        : await runServerSchedule(target.serverId, jobId)
      return response.run
    },
    onSuccess: (queryClient, run) => {
      invalidateScheduleQueries(queryClient)
      showToast.success(run.status === 'running' ? 'Schedule started' : 'Schedule run completed')
    },
    errorLabel: 'run schedule',
  })
}

export function useCancelScheduleTargetRun() {
  return useScheduleMutation({
    mutationFn: async ({ target, jobId, runId }: { target: ScheduleTargetRef; jobId: number; runId: number }) => {
      const response = target.kind === 'repo'
        ? await cancelRepoScheduleRun(target.repoId, jobId, runId)
        : await cancelServerScheduleRun(target.serverId, jobId, runId)
      return response.run
    },
    onSuccess: (queryClient) => {
      invalidateScheduleQueries(queryClient)
      showToast.success('Schedule run cancelled')
    },
    errorLabel: 'cancel schedule run',
  })
}
