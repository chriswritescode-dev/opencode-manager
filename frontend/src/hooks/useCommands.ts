import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listCommands } from '@/api/opencode'
import { isLocalOpenCodeServer, useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { serverScopedKey } from '@/lib/serverScope'
import type { CommandInfo } from '@opencode-manager/shared/opencode'
import { getBuiltinCommands } from '@/lib/builtinCommands'
import { rankByMatch } from '@/lib/fuzzyMatch'
import { useRecentCommandsStore } from '@/stores/recentCommandsStore'

function sortCommandsByName(commands: CommandInfo[]): CommandInfo[] {
  return [...commands].sort((a, b) => a.name.localeCompare(b.name))
}

interface UseCommandsOptions {
  directory?: string
  enabled?: boolean
  isDraft?: boolean
}

export function useCommands(options: UseCommandsOptions = {}) {
  const { directory, enabled = true, isDraft = false } = options
  const serverId = useOpenCodeServerId()
  const recentNames = useRecentCommandsStore((state) => state.names)

  const builtinCommands = useMemo(
    () => getBuiltinCommands(isLocalOpenCodeServer(serverId), { isDraft }),
    [serverId, isDraft],
  )

  const { data: loadedCommands, isLoading: loading, error } = useQuery({
    queryKey: serverScopedKey(['opencode', 'commands', directory ?? null], serverId),
    queryFn: async () => listCommands(directory, serverId),
    enabled,
    initialData: [],
    initialDataUpdatedAt: 0,
  })

  const commands = useMemo(() => {
    const allCommands = [...loadedCommands, ...builtinCommands]
    const uniqueCommands = allCommands.filter((command, index, self) =>
      index === self.findIndex((c) => c.name === command.name)
    )
    return sortCommandsByName(uniqueCommands)
  }, [builtinCommands, loadedCommands])

  const searchCommands = useCallback((query: string) => rankByMatch(commands, query, {
    getName: (command) => command.name,
    getDescription: (command) => command.description,
    recent: recentNames,
  }), [commands, recentNames])

  const findCommand = useCallback((name: string) => {
    const lowerName = name.toLowerCase()
    return commands.find((command) => command.name.toLowerCase() === lowerName)
  }, [commands])

  return {
    commands,
    recentNames,
    loading,
    error: error ? 'Failed to load commands' : null,
    searchCommands,
    findCommand,
  }
}
