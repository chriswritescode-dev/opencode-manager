import { memo, useId, type ReactNode } from 'react'
import { contextRingTone, contextUsageAccessibleLabel, type ContextUsage } from '@/lib/contextUsage'
import { useContextUsage } from '@/hooks/useContextUsage'
import { cn } from '@/lib/utils'

export interface ContextUsageRingProps {
  sessionID: string
  directory?: string
  revertMessageID?: string
  children: (descriptionId: string | undefined, usage: ContextUsage | null) => ReactNode
}

const RING_RADIUS = 20
const RING_CENTER = 22

export const ContextUsageRing = memo(function ContextUsageRing({
  sessionID,
  directory,
  revertMessageID,
  children,
}: ContextUsageRingProps) {
  const usage = useContextUsage(sessionID, directory, revertMessageID)
  const descriptionId = useId()
  const percentage = usage?.usagePercentage ?? null
  const arc = percentage === null ? null : Math.min(Math.max(percentage, 0), 100)

  return (
    <span className="relative inline-flex size-11 shrink-0 items-center justify-center">
      <svg
        data-testid="context-usage-ring"
        aria-hidden="true"
        viewBox="0 0 44 44"
        className={cn('pointer-events-none absolute inset-0 size-full -rotate-90', contextRingTone(percentage))}
      >
        <circle
          cx={RING_CENTER}
          cy={RING_CENTER}
          r={RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeWidth={2}
        />
        {arc !== null && (
          <circle
            data-testid="context-usage-ring-arc"
            cx={RING_CENTER}
            cy={RING_CENTER}
            r={RING_RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${arc} 100`}
          />
        )}
      </svg>
      {usage && (
        <span id={descriptionId} className="sr-only">
          {contextUsageAccessibleLabel(usage)}
        </span>
      )}
      {children(usage ? descriptionId : undefined, usage)}
    </span>
  )
})
