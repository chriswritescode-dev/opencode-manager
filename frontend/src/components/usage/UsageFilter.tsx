import { useState } from 'react'
import { Check, Laptop, Layers, ListFilter, Server, X } from 'lucide-react'
import {
  LOCAL_OPENCODE_SERVER_ID,
  USAGE_ALL_SERVERS_ID,
  type OpenCodeServer,
  type UsageFilterOption,
} from '@opencode-manager/shared/schemas'
import { LOCAL_SERVER_LABEL } from '@/components/navigation/LinkedServersNav'
import { BottomSheet, BottomSheetContent, BottomSheetHeader } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useMobile } from '@/hooks/useMobile'
import { cn } from '@/lib/utils'
import {
  EMPTY_USAGE_FILTER,
  hasActiveUsageFilter,
  isModelChecked,
  providerCheckState,
  toggleModelSelection,
  toggleProviderSelection,
  type UsageFilterSelection,
} from './usageFilterState'

export interface UsageFilterProps {
  filter: UsageFilterSelection
  onFilterChange: (filter: UsageFilterSelection) => void
  filterOptions: readonly UsageFilterOption[]
  serverSelection: string
  onServerChange: (serverId: string) => void
  enabledLinkedServers: readonly OpenCodeServer[]
}

function UsageFilterBody({
  filter,
  onFilterChange,
  filterOptions,
  serverSelection,
  onServerChange,
  enabledLinkedServers,
}: UsageFilterProps) {
  const showServers = enabledLinkedServers.length > 0
  const serverRows = showServers
    ? [
        { value: USAGE_ALL_SERVERS_ID, label: 'All servers', Icon: Layers },
        { value: LOCAL_OPENCODE_SERVER_ID, label: LOCAL_SERVER_LABEL, Icon: Laptop },
        ...enabledLinkedServers.map((server) => ({
          value: server.id,
          label: server.name,
          Icon: Server,
        })),
      ]
    : []

  return (
    <div className="flex flex-col gap-4">
      {showServers && (
        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Server</h3>
          <div data-usage-server-list className="flex flex-col">
            {serverRows.map(({ value, label, Icon }) => {
              const current = serverSelection === value
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={current}
                  onClick={() => onServerChange(value)}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-foreground hover:bg-accent',
                    current && 'bg-accent',
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {current && <Check className="h-4 w-4 shrink-0 text-foreground" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {filterOptions.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Providers and models
          </h3>
          <div className="flex flex-col gap-1">
            {filterOptions.map((option) => {
              const providerDomId = `usage-filter-provider-${option.providerId}`
              const state = providerCheckState(filter, option)
              return (
                <div key={option.providerId}>
                  <div className="flex min-h-11 items-center gap-2 px-1">
                    <Checkbox
                      id={providerDomId}
                      aria-label={option.name}
                      checked={state}
                      onCheckedChange={() => onFilterChange(toggleProviderSelection(filter, option))}
                    />
                    <Label
                      htmlFor={providerDomId}
                      className="min-h-11 flex-1 cursor-pointer text-sm font-medium text-foreground"
                    >
                      {option.name}
                    </Label>
                  </div>
                  {option.models.length > 0 && (
                    <div className="ml-6 flex flex-col">
                      {option.models.map((model) => {
                        const modelDomId = `usage-filter-model-${option.providerId}-${model.modelId}`
                        const checked = isModelChecked(filter, option.providerId, model.modelId)
                        return (
                          <div key={model.modelId} className="flex min-h-11 items-center gap-2 px-1">
                            <Checkbox
                              id={modelDomId}
                              aria-label={model.name}
                              checked={checked}
                              onCheckedChange={() => onFilterChange(toggleModelSelection(filter, option, model.modelId))}
                            />
                            <Label
                              htmlFor={modelDomId}
                              className="min-h-11 flex-1 cursor-pointer text-sm font-normal text-foreground"
                            >
                              {model.name}
                            </Label>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-border bg-card"
          onClick={() => onFilterChange(EMPTY_USAGE_FILTER)}
        >
          Reset
        </Button>
      </div>
    </div>
  )
}

export function UsageFilter(props: UsageFilterProps) {
  const [open, setOpen] = useState(false)
  const isMobile = useMobile()
  const active = hasActiveUsageFilter(props.filter)
  const triggerLabel = active ? 'Filter usage, active' : 'Filter usage'

  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      title={triggerLabel}
      aria-label={triggerLabel}
      onClick={isMobile ? () => setOpen(true) : undefined}
      className="relative size-11 rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      <ListFilter className="h-5 w-5" aria-hidden="true" />
      {active && (
        <span
          className="absolute right-2 top-2 h-2 w-2 rounded-full bg-highlight"
          aria-hidden="true"
        />
      )}
    </Button>
  )

  if (isMobile) {
    return (
      <>
        {trigger}
        <BottomSheet
          isOpen={open}
          onClose={() => setOpen(false)}
          heightClass="h-[85dvh]"
          ariaLabel="Filter usage"
        >
          <BottomSheetHeader className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-foreground">Filter usage</h2>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close"
              className="size-11 rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => setOpen(false)}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </Button>
          </BottomSheetHeader>
          <BottomSheetContent className="pb-safe">
            <UsageFilterBody {...props} />
          </BottomSheetContent>
        </BottomSheet>
      </>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-h-[70dvh] overflow-y-auto p-3">
        <UsageFilterBody {...props} />
      </PopoverContent>
    </Popover>
  )
}
