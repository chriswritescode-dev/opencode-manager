import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import { useModelStore } from '@/stores/modelStore'
import { useRecentCommandsStore } from '@/stores/recentCommandsStore'
import { useSendErrorStore } from '@/stores/sendErrorStore'
import { useSessionAgentStore } from '@/stores/sessionAgentStore'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { useSidebarServerStore } from '@/stores/sidebarServerStore'
import { useUIState } from '@/stores/uiStateStore'
import { useUserBash } from '@/stores/userBashStore'
import { useVoiceRequestStore } from '@/stores/voiceRequestStore'

export function resetTestStores(): void {
  useComposerDraftStore.setState({ drafts: {}, incoming: {} })
  useModelStore.setState({ newSessionPicks: {}, sessionPicks: {}, activeAgent: null })
  useRecentCommandsStore.setState({ names: [] })
  useSendErrorStore.setState({ errors: {} })
  useSessionAgentStore.setState({ agents: {} })
  useSessionAttentionStore.setState({
    version: 1,
    baselines: {},
    records: {},
    live: { serverId: null, unreadCount: 0, needsInputCount: 0, sessions: {} },
  })
  useSessionStatus.setState({
    statuses: new Map(),
    statusCache: new Map(),
    statusRevisions: new Map(),
    knownSessions: new Set(),
    outcomes: new Map(),
    parents: new Map(),
    directories: new Map(),
    sessionServers: new Map(),
    sessionProjects: new Map(),
    runningShells: new Map(),
    shellRevisions: new Map(),
    shellRevision: 0,
    revision: 0,
  })
  useSidebarServerStore.setState({ serverId: LOCAL_OPENCODE_SERVER_ID })
  useUIState.setState({ isEditingMessage: false, isToolRailMounted: false })
  useUserBash.setState({ userBashCommands: new Map() })
  useVoiceRequestStore.setState({ requested: false })
}
