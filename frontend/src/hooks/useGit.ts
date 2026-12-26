import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { gitFetch, gitPull, gitPush, gitCommit, gitStageFiles, gitUnstageFiles, gitDiscardFiles, fetchGitLog, fetchGitDiff, gitReset, gitRenameBranch, gitDeleteBranch, gitStashPush, gitStashApply, gitStashDrop, gitContinueOperation, gitAbortOperation, gitGenerateCommitMessage, gitIntegrateBranch, getApiErrorMessage, fetchGitStatus } from '@/api/git'
import { createBranch } from '@/api/repos'
import type { DeleteBranchRequest, DeleteBranchResult, IntegrateBranchRequest, IntegrateBranchResult, RenameBranchRequest, StashPushRequest } from '@opencode-manager/shared'
import type { Repo } from '@/api/types'
import type { GitCommit, GitStatusResponse } from '@opencode-manager/shared/types'
import { showToast } from '@/lib/toast'
import { invalidateRepoGitCaches, invalidateVcsInfoCache, setRepoGitStatusCaches } from '@/lib/queryInvalidation'
import { REPOS_QUERY_KEY } from '@/lib/repoQuery'

interface RepoGitMutationContext {
  repoId: number | undefined
  queryClient: QueryClient
  handleError: (cause: unknown) => void
}

interface RepoGitMutationConfig<TData, TVariables> extends RepoGitMutationContext {
  mutationFn: (repoId: number, variables: TVariables) => Promise<TData>
  successMessage?: string | ((data: TData, variables: TVariables) => string)
  statusFromData?: (data: TData) => GitStatusResponse | undefined
  statusRepoId?: (data: TData) => number
  invalidate?: (queryClient: QueryClient, repoId: number, data: TData, variables: TVariables) => void
  onError?: ((cause: unknown) => void) | null
}

function useRepoGitMutation<TData, TVariables>(
  { repoId, queryClient, handleError, mutationFn, successMessage, statusFromData, statusRepoId, invalidate, onError }: RepoGitMutationConfig<TData, TVariables>,
) {
  return useMutation({
    mutationFn: (variables: TVariables) => {
      if (!repoId) throw new Error('No repo ID')
      return mutationFn(repoId, variables)
    },
    onSuccess: (data, variables) => {
      if (repoId) {
        const targetRepoId = statusRepoId?.(data) ?? repoId
        const status = statusFromData?.(data)
        if (status) setRepoGitStatusCaches(queryClient, targetRepoId, status)
        invalidate?.(queryClient, targetRepoId, data, variables)
      }
      if (successMessage) {
        showToast.success(successMessage instanceof Function ? successMessage(data, variables) : successMessage)
      }
    },
    onError: onError === null ? undefined : (onError ?? handleError),
  })
}

export function useGit(repoId: number | undefined, onError?: (cause: unknown) => void) {
  const queryClient = useQueryClient()

  const handleError = (cause: unknown) => {
    if (onError) {
      onError(cause)
    } else {
      showToast.error(getApiErrorMessage(cause))
    }
  }

  const mutationContext = { repoId, queryClient, handleError }

  const fetch = useRepoGitMutation<GitStatusResponse, void>({
    ...mutationContext,
    mutationFn: (id) => gitFetch(id),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false }),
    successMessage: 'Fetch completed',
  })

  const pull = useRepoGitMutation<GitStatusResponse, void>({
    ...mutationContext,
    mutationFn: (id) => gitPull(id),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false }),
    successMessage: 'Pull completed',
  })

  const push = useRepoGitMutation<GitStatusResponse, { setUpstream?: boolean } | undefined>({
    ...mutationContext,
    mutationFn: (id, options) => gitPush(id, options?.setUpstream ?? false),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false }),
    successMessage: 'Push completed',
  })

  const commit = useRepoGitMutation<GitStatusResponse, { message: string; stagedPaths?: string[] }>({
    ...mutationContext,
    mutationFn: (id, { message, stagedPaths }) => gitCommit(id, message, stagedPaths),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false }),
    successMessage: 'Commit created',
  })

  const stageFilesMutation = useRepoGitMutation<GitStatusResponse, string[]>({
    ...mutationContext,
    mutationFn: (id, paths) => gitStageFiles(id, paths),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false }),
    successMessage: 'Files staged',
  })

  const unstageFilesMutation = useRepoGitMutation<GitStatusResponse, string[]>({
    ...mutationContext,
    mutationFn: (id, paths) => gitUnstageFiles(id, paths),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false }),
    successMessage: 'Files unstaged',
  })

  const discardFilesMutation = useRepoGitMutation<GitStatusResponse, { paths: string[]; staged: boolean }>({
    ...mutationContext,
    mutationFn: (id, { paths, staged }) => gitDiscardFiles(id, paths, staged),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false }),
  })

  const log = useRepoGitMutation<{ commits: GitCommit[] }, { limit?: number }>({
    ...mutationContext,
    mutationFn: (id, { limit }) => fetchGitLog(id, limit),
  })

  const diff = useRepoGitMutation<{ diff: string }, string>({
    ...mutationContext,
    mutationFn: (id, path) => fetchGitDiff(id, path),
  })

  const createBranchMutation = useRepoGitMutation<{ createdRepo: Repo; status: GitStatusResponse }, string>({
    ...mutationContext,
    mutationFn: async (id, branchName) => {
      const createdRepo = await createBranch(id, branchName)
      return { createdRepo, status: await fetchGitStatus(id) }
    },
    statusFromData: (data) => data.status,
    invalidate: (client, id, { createdRepo }) => {
      invalidateRepoGitCaches(client, id, { invalidateStatus: false })
      invalidateVcsInfoCache(client, createdRepo.fullPath)
    },
    successMessage: 'Branch created',
  })

  const resetMutation = useRepoGitMutation<GitStatusResponse, string>({
    ...mutationContext,
    mutationFn: (id, commitHash) => gitReset(id, commitHash),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false }),
    successMessage: 'Reset to commit',
  })

  const renameBranchMutation = useRepoGitMutation<GitStatusResponse, RenameBranchRequest>({
    ...mutationContext,
    mutationFn: gitRenameBranch,
    statusFromData: (data) => data,
    invalidate: (client, id) => {
      invalidateRepoGitCaches(client, id, { invalidateStatus: false })
      invalidateVcsInfoCache(client, client.getQueryData<Repo>(['repo', id])?.fullPath)
    },
    successMessage: 'Branch renamed',
  })

  const deleteBranchMutation = useRepoGitMutation<DeleteBranchResult & { status: GitStatusResponse }, DeleteBranchRequest>({
    ...mutationContext,
    mutationFn: gitDeleteBranch,
    statusFromData: (data) => data.status,
    invalidate: (client, id) => {
      client.invalidateQueries({ queryKey: ['branches', id] })
      invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false })
    },
    successMessage: 'Branch deleted',
  })

  const stashPushMutation = useRepoGitMutation<GitStatusResponse, StashPushRequest>({
    ...mutationContext,
    mutationFn: gitStashPush,
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, {
      invalidateStatus: false,
      invalidateRepoMeta: false,
      invalidateStashes: true,
    }),
    successMessage: 'Changes stashed',
  })

  const handleStashActionError = (cause: unknown) => {
    if (repoId) {
      invalidateRepoGitCaches(queryClient, repoId, {
        invalidateRepoListStatus: true,
        invalidateStashes: true,
      })
    }
    handleError(cause)
  }

  const stashApplyMutation = useRepoGitMutation<GitStatusResponse, { index: number; hash: string; pop: boolean }>({
    ...mutationContext,
    mutationFn: (id, { index, hash, pop }) => gitStashApply(id, index, { hash, pop }),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, {
      invalidateStatus: false,
      invalidateRepoMeta: false,
      invalidateStashes: true,
    }),
    successMessage: (_data, variables) => (variables.pop ? 'Stash popped' : 'Stash applied'),
    onError: handleStashActionError,
  })

  const stashDropMutation = useRepoGitMutation<GitStatusResponse, { index: number; hash: string }>({
    ...mutationContext,
    mutationFn: (id, { index, hash }) => gitStashDrop(id, index, { hash }),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, {
      invalidateStatus: false,
      invalidateRepoMeta: false,
      invalidateStashes: true,
    }),
    successMessage: 'Stash dropped',
    onError: handleStashActionError,
  })

  const continueOperationMutation = useRepoGitMutation<GitStatusResponse, void>({
    ...mutationContext,
    mutationFn: (id) => gitContinueOperation(id),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false }),
    successMessage: 'Operation continued',
    onError: (error) => {
      if (repoId) invalidateRepoGitCaches(queryClient, repoId, { invalidateRepoListStatus: true })
      handleError(error)
    },
  })

  const abortOperationMutation = useRepoGitMutation<GitStatusResponse, void>({
    ...mutationContext,
    mutationFn: (id) => gitAbortOperation(id),
    statusFromData: (data) => data,
    invalidate: (client, id) => invalidateRepoGitCaches(client, id, { invalidateStatus: false }),
    successMessage: 'Operation aborted',
  })

  const generateCommitMessageMutation = useRepoGitMutation<{ message: string }, void>({
    ...mutationContext,
    mutationFn: (id) => gitGenerateCommitMessage(id),
  })

  const integrateBranchMutation = useRepoGitMutation<IntegrateBranchResult & { targetStatus: GitStatusResponse }, IntegrateBranchRequest>({
    ...mutationContext,
    mutationFn: gitIntegrateBranch,
    statusFromData: (data) => data.targetStatus,
    statusRepoId: (data) => data.targetRepoId,
    invalidate: (client, id) => {
      invalidateRepoGitCaches(client, id, { invalidateStatus: false, invalidateRepoMeta: false })
      client.invalidateQueries({ queryKey: REPOS_QUERY_KEY })
    },
    successMessage: (data, request) => {
      const noun = data.integratedCommits === 1 ? 'commit' : 'commits'
      return `Integrated ${data.integratedCommits} ${noun} into ${request.targetBranch}`
    },
    onError: null,
  })

  return {
    fetch,
    pull,
    push,
    commit,
    stageFiles: stageFilesMutation,
    unstageFiles: unstageFilesMutation,
    discardFiles: discardFilesMutation,
    log,
    diff,
    createBranch: createBranchMutation,
    reset: resetMutation,
    renameBranch: renameBranchMutation,
    deleteBranch: deleteBranchMutation,
    stashPush: stashPushMutation,
    stashApply: stashApplyMutation,
    stashDrop: stashDropMutation,
    continueOperation: continueOperationMutation,
    abortOperation: abortOperationMutation,
    generateCommitMessage: generateCommitMessageMutation,
    integrateBranch: integrateBranchMutation,
  }
}
