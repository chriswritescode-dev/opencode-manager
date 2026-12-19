import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { settingsApi } from '@/api/settings'
import type { UserPreferences } from '@/api/types/settings'
import { invalidateConfigCaches } from '@/lib/queryInvalidation'

const CONFIG_AFFECTING_PREFERENCE_KEYS: ReadonlySet<string> = new Set<keyof UserPreferences>([
  'serverEnvVars',
  'disabledDefaultServerEnvVars',
  'sandbox',
  'gitCredentials',
  'defaultGitCredentialId',
  'gitIdentity',
  'gitIdentities',
  'lastKnownGoodConfig',
  'customCommands',
])

const mutationSequences = new WeakMap<QueryClient, Map<string, number>>()

function nextMutationSequence(queryClient: QueryClient, userId: string): number {
  let byUser = mutationSequences.get(queryClient)
  if (!byUser) {
    byUser = new Map<string, number>()
    mutationSequences.set(queryClient, byUser)
  }
  const next = (byUser.get(userId) ?? 0) + 1
  byUser.set(userId, next)
  return next
}

function isLatestMutation(queryClient: QueryClient, userId: string, sequence: number | undefined): boolean {
  return sequence !== undefined && mutationSequences.get(queryClient)?.get(userId) === sequence
}

function affectsConfigCaches(updates: Partial<UserPreferences>): boolean {
  return Object.keys(updates).some((key) => CONFIG_AFFECTING_PREFERENCE_KEYS.has(key))
}

export function useSettings(userId = 'default', options: { enabled?: boolean } = {}) {
  const queryClient = useQueryClient()

  const { data, isLoading, error } = useQuery({
    queryKey: ['settings', userId],
    queryFn: () => settingsApi.getSettings(userId),
    staleTime: 1000 * 60 * 5,
    enabled: options.enabled ?? true,
  })

  const updateMutation = useMutation({
    mutationKey: ['settings', userId],
    mutationFn: (updates: Partial<UserPreferences>) =>
      settingsApi.updateSettings({ preferences: updates }, userId),
    onMutate: async (updates) => {
      const sequence = nextMutationSequence(queryClient, userId)
      await queryClient.cancelQueries({ queryKey: ['settings', userId] })

      const previousData = queryClient.getQueryData(['settings', userId])

      queryClient.setQueryData(['settings', userId], (old: typeof data) => {
        if (!old) return old
        return {
          ...old,
          preferences: {
            ...old.preferences,
            ...updates,
          },
          updatedAt: Date.now(),
        }
      })

      return { previousData, sequence }
    },
    onSuccess: (serverData, _updates, context) => {
      if (isLatestMutation(queryClient, userId, context?.sequence)) {
        queryClient.setQueryData(['settings', userId], serverData)
      }
    },
    onError: (_err, _updates, context) => {
      if (isLatestMutation(queryClient, userId, context?.sequence) && context?.previousData) {
        queryClient.setQueryData(['settings', userId], context.previousData)
      }
    },
    onSettled: (_data, error, updates, context) => {
      if (!error) {
        if (affectsConfigCaches(updates)) {
          invalidateConfigCaches(queryClient)
        }
        return
      }
      if (!isLatestMutation(queryClient, userId, context?.sequence)) return
      if (!context?.previousData) {
        queryClient.invalidateQueries({ queryKey: ['settings', userId] })
      }
    },
  })

  const resetMutation = useMutation({
    mutationFn: () => settingsApi.resetSettings(userId),
    onSuccess: (newData) => {
      nextMutationSequence(queryClient, userId)
      queryClient.setQueryData(['settings', userId], newData)
    },
  })

  return {
    settings: data,
    preferences: data?.preferences,
    isLoading,
    error,
    updateSettings: updateMutation.mutate,
    updateSettingsAsync: updateMutation.mutateAsync,
    resetSettings: resetMutation.mutate,
    isUpdating: updateMutation.isPending,
    isResetting: resetMutation.isPending,
  }
}

export function useSettingPreference<K extends keyof UserPreferences>(
  key: K,
  fallback: NonNullable<UserPreferences[K]>,
  userId = 'default',
): NonNullable<UserPreferences[K]> {
  const { data } = useQuery({
    queryKey: ['settings', userId],
    queryFn: () => settingsApi.getSettings(userId),
    staleTime: 1000 * 60 * 5,
    select: (settings): NonNullable<UserPreferences[K]> => {
      const value = settings.preferences[key]
      return value !== undefined && value !== null ? value : fallback
    },
  })
  return data ?? fallback
}
