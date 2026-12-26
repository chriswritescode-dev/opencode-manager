export type { Repo } from '../../../shared/src/types'

interface CreateRepoInputBase {
  localPath: string
  sourcePath?: string
  branch?: string
  defaultBranch: string
  cloneStatus: 'cloning' | 'ready' | 'error'
  clonedAt: number
  isWorktree?: boolean
}

interface CreateLocalRepoInput extends CreateRepoInputBase {
  isLocal: true
  repoUrl?: string
}

interface CreateRemoteRepoInput extends CreateRepoInputBase {
  isLocal?: false
  repoUrl: string
}

export type CreateRepoInput = CreateLocalRepoInput | CreateRemoteRepoInput
