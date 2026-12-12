import { useEffect, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { onServiceWorkerUpdate, offServiceWorkerUpdate } from '@/lib/serviceWorker'

interface PwaUpdatePromptProps {
  subscribeToUpdate?: typeof onServiceWorkerUpdate
  unsubscribeFromUpdate?: typeof offServiceWorkerUpdate
}

export function PwaUpdatePrompt({
  subscribeToUpdate = onServiceWorkerUpdate,
  unsubscribeFromUpdate = offServiceWorkerUpdate,
}: PwaUpdatePromptProps = {}) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    subscribeToUpdate(() => setVisible(true))
    return () => unsubscribeFromUpdate()
  }, [subscribeToUpdate, unsubscribeFromUpdate])

  if (!visible) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-area-top)+3.5rem)] z-50 flex justify-center px-3 md:top-3"
    >
      <div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-card/95 py-1 pl-3 pr-1.5 text-xs text-foreground shadow-lg backdrop-blur-md">
        <span className="size-1.5 shrink-0 rounded-full bg-info" aria-hidden="true" />
        <span className="whitespace-nowrap font-medium">Update ready</span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 active:scale-95"
        >
          <RefreshCw className="size-3 shrink-0" aria-hidden="true" />
          <span>Reload</span>
        </button>
        <button
          type="button"
          aria-label="Dismiss update notice"
          onClick={() => setVisible(false)}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
