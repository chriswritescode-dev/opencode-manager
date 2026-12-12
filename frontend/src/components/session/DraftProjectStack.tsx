import { Check, FolderPlus, LayoutGrid } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatPeekTimestamp, projectTileFor } from '@/components/navigation/drawerRowFormat'
import type { DraftProject } from './draftProjects'

interface DraftProjectStackProps {
  projects: readonly DraftProject[]
  selectedKey: string | null
  collapsed: boolean
  onSelect: (key: string) => void
  onOpenPicker: () => void
}

export function DraftProjectStack({
  projects,
  selectedKey,
  collapsed,
  onSelect,
  onOpenPicker,
}: DraftProjectStackProps) {
  const selected = projects.find((project) => project.key === selectedKey) ?? projects[0]
  const siblings = projects.map((project) => project.name)
  const hasProjects = projects.length > 0

  if (collapsed && selected) {
    const tile = projectTileFor(selected.name, siblings)
    return (
      <div className="flex px-2 pb-2">
        <div
          data-testid="draft-project-chip"
          className="inline-flex min-h-9 min-w-0 items-center gap-2 rounded-full border border-border bg-card px-3"
        >
          <span
            aria-hidden="true"
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-md text-2xs font-semibold uppercase',
              tile.toneClass,
            )}
          >
            {tile.initials}
          </span>
          <span className="truncate text-xs text-foreground">{selected.name}</span>
        </div>
      </div>
    )
  }

  return (
    <div
      data-testid="draft-project-stack"
      role="group"
      aria-label="Recent projects"
      className="mx-2 mb-2 overflow-hidden rounded-2xl border border-border bg-card shadow-lg"
    >
      {hasProjects &&
        projects.map((project) => {
          const tile = projectTileFor(project.name, siblings)
          const isSelected = project.key === selected?.key
          return (
            <button
              key={project.key}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(project.key)}
              className={cn(
                'flex min-h-11 w-full items-center gap-3 px-3 text-left transition-colors',
                isSelected ? 'bg-accent text-foreground' : 'text-foreground hover:bg-accent/60',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-md text-2xs font-semibold uppercase',
                  tile.toneClass,
                )}
              >
                {tile.initials}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{project.name}</span>
              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                {formatPeekTimestamp(project.updatedAt, Date.now())}
              </span>
              {isSelected && (
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check aria-hidden="true" className="size-3" />
                </span>
              )}
            </button>
          )
        })}
      <button
        type="button"
        onClick={onOpenPicker}
        className={cn(
          'flex min-h-11 w-full items-center gap-3 px-3 text-left text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground',
          hasProjects && 'border-t border-border',
        )}
      >
        {hasProjects ? (
          <LayoutGrid aria-hidden="true" className="size-5 shrink-0" />
        ) : (
          <FolderPlus aria-hidden="true" className="size-5 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate text-sm">
          {hasProjects ? 'All Projects' : 'Choose Folder…'}
        </span>
      </button>
    </div>
  )
}
