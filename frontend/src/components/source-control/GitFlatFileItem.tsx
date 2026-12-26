import { Button } from '@/components/ui/button'
import { Plus, Minus, FileText, FilePlus, FileX, FileSearch, CircleDot, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useMobile } from '@/hooks/useMobile'
import type { GitFileStatus } from '@opencode-manager/shared/types'
import { GIT_STATUS_COLORS, GIT_UI_COLORS } from '@/lib/git-status-styles'

interface GitFlatFileItemProps {
  file: GitFileStatus
  isSelected: boolean
  onSelect: (path: string, staged: boolean) => void
  onStage?: (path: string) => void
  onUnstage?: (path: string) => void
  onDiscard?: (path: string, staged: boolean) => void
}

const statusIcons = {
  modified: FileSearch,
  added: FilePlus,
  deleted: FileX,
  renamed: FileSearch,
  untracked: CircleDot,
  copied: FilePlus,
}

export function GitFlatFileItem({ file, isSelected, onSelect, onStage, onUnstage, onDiscard }: GitFlatFileItemProps) {
  const isMobile = useMobile()
  const StatusIcon = statusIcons[file.status] || FileText
  const statusColor = GIT_STATUS_COLORS[file.status] || 'text-muted-foreground'

  const isDirectory = file.path.endsWith('/')
  const normalizedPath = file.path.replace(/\/+$/, '')
  const baseName = normalizedPath.split('/').pop() || normalizedPath
  const fileName = isDirectory ? `${baseName}/` : baseName
  const dirPath = normalizedPath.includes('/') ? normalizedPath.substring(0, normalizedPath.lastIndexOf('/')) : ''
  const actionButtonClass = cn(
    'h-6 w-6 p-0 transition-opacity flex-shrink-0',
    isMobile
      ? 'opacity-100'
      : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100'
  )

  const handleAction = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (file.staged && onUnstage) {
      onUnstage(file.path)
    } else if (!file.staged && onStage) {
      onStage(file.path)
    }
  }

  const handleDiscard = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (onDiscard) {
      onDiscard(file.path, file.staged)
    }
  }

  return (
    <div
      className={cn(
        'group flex items-center gap-2 px-2 py-1 rounded cursor-pointer hover:bg-accent transition-colors',
        isSelected && 'bg-accent'
      )}
      onClick={() => onSelect(file.path, file.staged)}
    >
      <StatusIcon className={cn('w-4 h-4 flex-shrink-0', statusColor)} />
      <div className="flex-1 min-w-0 flex items-center gap-1">
        <span className="text-sm truncate">{fileName}</span>
        {dirPath && (
          <span className="text-xs text-muted-foreground truncate">
            {dirPath}
          </span>
        )}
      </div>
      {file.staged && (
        <span className={cn('text-2xs px-1.5 py-0.5 rounded flex-shrink-0', GIT_UI_COLORS.stagedBadge)}>
          staged
        </span>
      )}
      {(file.additions !== undefined || file.deletions !== undefined) && (
        <div className="flex items-center gap-1 text-xs flex-shrink-0">
          {file.additions !== undefined && file.additions > 0 && (
            <span className="text-diff-add">+{file.additions}</span>
          )}
          {file.deletions !== undefined && file.deletions > 0 && (
            <span className="text-diff-delete">-{file.deletions}</span>
          )}
        </div>
      )}
      {(onStage || onUnstage) && (
        <Button
          variant="ghost"
          size="sm"
          className={actionButtonClass}
          onClick={handleAction}
          aria-label={file.staged ? `Unstage ${fileName}` : `Stage ${fileName}`}
        >
          {file.staged ? (
            <Minus className={cn('w-3 h-3', GIT_UI_COLORS.unstage)} />
          ) : (
            <Plus className={cn('w-3 h-3', GIT_UI_COLORS.stage)} />
          )}
        </Button>
      )}
      {onDiscard && (
        <Button
          variant="ghost"
          size="sm"
          className={actionButtonClass}
          onClick={handleDiscard}
          title="Discard changes"
          aria-label={`Discard changes to ${fileName}`}
        >
          <RotateCcw className="w-3 h-3 text-destructive" />
        </Button>
      )}
    </div>
  )
}
