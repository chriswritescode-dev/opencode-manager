import { cn } from '@/lib/utils'
import {
  resolvePaneLayout,
  workbenchTabKind,
  type WorkbenchPaneLayout,
  type WorkbenchTab,
} from '@/lib/workbench/workbenchReducer'
import { useWorkbench } from './workbench-context'

const OPTIONS: readonly { layout: WorkbenchPaneLayout; label: string; compactLabel?: string }[] = [
  { layout: 'split', label: 'Split' },
  { layout: 'chat', label: 'Chat' },
  { layout: 'terminal', label: 'Terminal', compactLabel: 'Term' },
]

export function WorkbenchLayoutSwitcher({ tab, compact }: { tab: WorkbenchTab; compact?: boolean }) {
  const workbench = useWorkbench()
  if (!workbench || workbenchTabKind(tab) !== 'paired') return null

  const active = resolvePaneLayout(tab)

  return (
    <div role="group" aria-label="Pane layout" className="flex items-center">
      {OPTIONS.map((option) => (
        <button
          key={option.layout}
          type="button"
          aria-pressed={active === option.layout}
          aria-label={option.layout === 'terminal' ? 'Terminal' : undefined}
          onClick={() => workbench.setPaneLayout(tab.id, option.layout)}
          className={cn(
            'h-5 border border-border px-2 text-2xs',
            active === option.layout
              ? 'bg-muted text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {compact && option.compactLabel ? option.compactLabel : option.label}
        </button>
      ))}
    </div>
  )
}
