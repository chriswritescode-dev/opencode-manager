import { FetchError } from '@/api/fetchWrapper'
import { getRepo, listRepos } from '@/api/repos'

const REPOS_QUERY_KEY = ['repos'] as const

export function reposQueryOptions(options: { enabled?: boolean; staleTime?: number } = {}) {
  return {
    queryKey: REPOS_QUERY_KEY,
    queryFn: listRepos,
    ...options,
  }
}

export function repoQueryOptions(repoId: number) {
  return {
    queryKey: ['repo', repoId] as const,
    queryFn: () => getRepo(repoId),
    retry: (failureCount: number, cause: unknown) =>
      !(cause instanceof FetchError && cause.statusCode === 404) && failureCount < 3,
  }
}
