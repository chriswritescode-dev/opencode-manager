import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID, USAGE_ALL_SERVERS_ID } from '@opencode-manager/shared/schemas'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LOCAL_SERVER_LABEL } from '@/components/navigation/LinkedServersNav'
import { UsageDashboard } from '@/components/usage/UsageDashboard'
import { UsageFilter } from '@/components/usage/UsageFilter'
import { EMPTY_USAGE_FILTER, type UsageFilterSelection } from '@/components/usage/usageFilterState'
import { useOpenCodeServers } from '@/hooks/useOpenCodeServers'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { useUsageDialog } from '@/hooks/useUsageDialog'
import { useUsagePreferences } from '@/hooks/useUsagePreferences'
import { useUsageReport } from '@/hooks/useUsage'

function UsageDialogContent({ onClose }: { onClose: () => void }) {
  const [sharedServerId, selectServer] = useSidebarServerSelection()
  const { servers } = useOpenCodeServers()
  const { metric, setMetric, range, setRange } = useUsagePreferences()
  const [allServersRequested, setAllServersRequested] = useState(false)
  const [filter, setFilter] = useState<UsageFilterSelection>(EMPTY_USAGE_FILTER)

  const enabledLinkedServers = useMemo(
    () => servers.filter((server) => server.enabled).sort((a, b) => a.name.localeCompare(b.name)),
    [servers],
  )
  const hasEnabledLinkedServers = enabledLinkedServers.length > 0
  const selectedLinked = enabledLinkedServers.find((server) => server.id === sharedServerId)
  const sharedEffectiveServerId = selectedLinked ? selectedLinked.id : LOCAL_OPENCODE_SERVER_ID
  const usingAllServers = allServersRequested && hasEnabledLinkedServers
  const requestServerId = usingAllServers ? USAGE_ALL_SERVERS_ID : sharedEffectiveServerId

  const { report, isLoading, isPlaceholderData, isError, error, refetch } = useUsageReport({
    range,
    filter,
    serverId: requestServerId,
    enabled: true,
  })

  const headerServerName = usingAllServers
    ? 'All servers'
    : sharedEffectiveServerId === LOCAL_OPENCODE_SERVER_ID
      ? LOCAL_SERVER_LABEL
      : selectedLinked?.name ?? sharedEffectiveServerId

  const handleServerChange = (nextServerId: string) => {
    if (nextServerId === USAGE_ALL_SERVERS_ID) {
      if (!usingAllServers) setFilter(EMPTY_USAGE_FILTER)
      setAllServersRequested(true)
      return
    }
    if (usingAllServers || sharedEffectiveServerId !== nextServerId) {
      setFilter(EMPTY_USAGE_FILTER)
    }
    setAllServersRequested(false)
    selectServer(nextServerId)
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <DialogTitle className="shrink-0 text-lg font-semibold text-foreground">Usage</DialogTitle>
          {hasEnabledLinkedServers && (
            <span className="min-w-0 truncate text-sm text-muted-foreground">{headerServerName}</span>
          )}
        </div>
        <UsageFilter
          filter={filter}
          onFilterChange={setFilter}
          filterOptions={report?.status === 'available' ? report.filterOptions : []}
          serverSelection={usingAllServers ? USAGE_ALL_SERVERS_ID : sharedEffectiveServerId}
          onServerChange={handleServerChange}
          enabledLinkedServers={enabledLinkedServers}
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-safe">
        <UsageDashboard
          metric={metric}
          range={range}
          onMetricChange={setMetric}
          onRangeChange={setRange}
          report={report}
          isLoading={isLoading}
          isPlaceholderData={isPlaceholderData}
          isError={isError}
          error={error}
          filter={filter}
          onResetFilter={() => setFilter(EMPTY_USAGE_FILTER)}
          onRetry={() => {
            void refetch()
          }}
        />
      </div>
    </>
  )
}

export function UsageDialog() {
  const { isOpen, close } = useUsageDialog()
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      {isOpen ? (
        <DialogContent
          mobileFullscreen
          hideCloseButton
          className="flex flex-col gap-0 sm:h-[85dvh] sm:max-w-2xl sm:p-0"
        >
          <UsageDialogContent onClose={close} />
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
