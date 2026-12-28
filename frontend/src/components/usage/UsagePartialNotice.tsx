import { TriangleAlert } from 'lucide-react'
import type { UsageServerResult } from '@opencode-manager/shared/schemas'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

export interface UsagePartialNoticeProps {
  servers: UsageServerResult[]
  onRetry: () => void
}

export function UsagePartialNotice({ servers, onRetry }: UsagePartialNoticeProps) {
  const unavailable = servers.filter(
    (server): server is Extract<UsageServerResult, { status: 'unavailable' }> => server.status === 'unavailable',
  )
  if (unavailable.length === 0) return null

  return (
    <Alert role="status" className="border-border bg-card">
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1 text-sm text-foreground">
          <span>Totals are partial.</span>{' '}
          {unavailable.map((server, index) => (
            <span key={server.serverId}>
              {index > 0 && ' · '}
              {`${server.name}: ${server.message}`}
            </span>
          ))}
          <div className="mt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-border bg-card"
              onClick={onRetry}
            >
              Try again
            </Button>
          </div>
        </div>
      </div>
    </Alert>
  )
}
