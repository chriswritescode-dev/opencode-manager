import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { useSession } from '@/hooks/useOpenCode'
import { useSessionAgent } from '@/hooks/useSessionAgent'
import { useModelSelection } from '@/hooks/useModelSelection'
import { usePermissionModeToggle } from '@/hooks/usePermissionModeToggle'
import { useSandboxToggle } from '@/hooks/useSandboxToggle'
import { Switch } from '@/components/ui/switch'
import { ContextUsageRing } from '@/components/session/ContextUsageRing'
import { formatContextUsage } from '@/lib/contextUsage'
import { cn } from '@/lib/utils'
import { formatSessionCost, useSessionCost } from './useSessionCost'

export interface SessionDetailsCardProps {
  sessionId: string
  directory?: string
  remote: boolean
  isChild: boolean
  onOpenModelPicker?: () => void
  onOpenUsage?: () => void
}

interface DetailRowProps {
  label: string
  children: ReactNode
  className?: string
}

function DetailRow({ label, children, className }: DetailRowProps) {
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-3 px-3 py-2', className)}>
      <span className="text-sm text-foreground">{label}</span>
      <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">{children}</div>
    </div>
  )
}

export function SessionDetailsCard({
  sessionId,
  directory,
  remote,
  isChild,
  onOpenModelPicker,
  onOpenUsage,
}: SessionDetailsCardProps) {
  const serverId = useOpenCodeServerId()
  const { data: session } = useSession(sessionId, directory)
  const { model, variant } = useSessionAgent(sessionId, directory)
  const { info } = useModelSelection(
    directory,
    session ? { id: session.id, agent: session.agent, model: session.model } : undefined,
  )
  const { cost } = useSessionCost(session, serverId, Boolean(session))
  const permission = usePermissionModeToggle(sessionId, directory ?? '', {
    enabled: !isChild && Boolean(directory),
  })
  const sandbox = useSandboxToggle(sessionId, { enabled: !remote && Boolean(directory) })

  const modelParts = [model?.providerID, model?.modelID, variant ? `(${variant})` : undefined].filter(
    (part): part is string => Boolean(part),
  )
  const modelLabel = modelParts.length > 0 ? modelParts.join(' · ') : 'No model selected'
  const costText = cost === undefined ? '—' : formatSessionCost(cost)

  return (
    <div className="flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={onOpenModelPicker}
        aria-label="Model"
        className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-xs text-muted-foreground">Model</span>
          <span className="truncate text-sm text-foreground">{info?.name ?? modelLabel}</span>
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <DetailRow label="Context">
        <ContextUsageRing sessionID={sessionId} directory={directory} revertMessageID={session?.revert?.messageID}>
          {(descriptionId, usage) => (
            <span
              aria-describedby={descriptionId}
              className="text-xs font-medium text-foreground"
            >
              {usage ? formatContextUsage(usage) : '—'}
            </span>
          )}
        </ContextUsageRing>
      </DetailRow>
      <button
        type="button"
        onClick={onOpenUsage}
        aria-label={`Session usage, cost ${costText}`}
        className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="text-sm text-foreground">Cost</span>
        <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <span className="text-sm text-foreground">{costText}</span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </span>
      </button>
      {!isChild && (
        <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm text-foreground">Permission Mode</span>
            <span className="truncate text-xs text-muted-foreground">{permission.label}</span>
          </div>
          <Switch
            className="shrink-0"
            aria-label="Permission mode"
            checked={permission.isAuto}
            onCheckedChange={() => permission.toggle()}
            disabled={permission.disabled}
          />
        </div>
      )}
      {!remote && sandbox.loaded && sandbox.available && (
        <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm text-foreground">Sandbox</span>
            <span className="truncate text-xs text-muted-foreground">{sandbox.label}</span>
          </div>
          <Switch
            className="shrink-0"
            aria-label="Sandbox"
            checked={sandbox.isSandboxed}
            onCheckedChange={() => sandbox.toggle()}
            disabled={sandbox.disabled}
          />
        </div>
      )}
    </div>
  )
}
