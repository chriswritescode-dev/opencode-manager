import { useState, type ReactNode } from 'react'
import { Server, Trash2 } from 'lucide-react'
import { BottomSheet, BottomSheetContent, BottomSheetHeader } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useMobile } from '@/hooks/useMobile'
import { cn } from '@/lib/utils'
import { DeleteSessionDialog } from './DeleteSessionDialog'
import type { SessionActions } from './sessionActions'
import { SessionSheetHero } from './details/SessionSheetHero'
import { SessionActionGrid } from './details/SessionActionGrid'
import { SessionDetailsCard } from './details/SessionDetailsCard'
import { SessionSheetToggles } from './details/SessionSheetToggles'

export interface SessionDetailsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  serverName?: string
  remote: boolean
  project: string
  branch?: string | null
  directory?: string
  onRename: (title: string) => Promise<void>
  sessionId?: string
  actions?: SessionActions
  isChild?: boolean
  mediaSlot?: ReactNode
  toolsSlot?: ReactNode
  onOpenModelPicker?: () => void
  onOpenUsage?: () => void
  onDeleted?: () => void
}

interface InfoRowProps {
  label: string
  value: string
  mono?: boolean
  leading?: ReactNode
}

function InfoRow({ label, value, mono, leading }: InfoRowProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 items-start gap-1.5">
        {leading}
        <span className={cn('min-w-0 select-text break-words', mono && 'font-mono text-xs')}>
          {value}
        </span>
      </div>
    </div>
  )
}

export function SessionDetailsSheet({
  open,
  onOpenChange,
  title,
  serverName,
  remote,
  project,
  branch,
  directory,
  onRename,
  sessionId,
  actions,
  isChild = false,
  mediaSlot,
  toolsSlot,
  onOpenModelPicker,
  onOpenUsage,
  onDeleted,
}: SessionDetailsSheetProps) {
  const isMobile = useMobile()
  const [saving, setSaving] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleClose = () => {
    if (saving) return
    setDeleteOpen(false)
    onOpenChange(false)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      handleClose()
      return
    }
    onOpenChange(true)
  }

  const handleOpenModelPicker = () => {
    onOpenChange(false)
    onOpenModelPicker?.()
  }

  const handleOpenUsage = () => {
    onOpenChange(false)
    onOpenUsage?.()
  }

  const handleDelete = async () => {
    if (!actions) return
    setDeleting(true)
    try {
      await actions.lifecycle.remove()
      setDeleteOpen(false)
      onOpenChange(false)
      onDeleted?.()
    } catch {
    } finally {
      setDeleting(false)
    }
  }

  const hero = (
    <SessionSheetHero
      title={title}
      project={project}
      directory={directory}
      branch={branch}
      sessionId={sessionId}
      saving={saving}
      onSavingChange={setSaving}
      onRename={onRename}
      onAutoRename={actions?.autoRename}
    />
  )

  const body = isMobile ? (
    <div className="flex min-w-0 flex-col gap-4 pb-6">
      {hero}
      {actions && <SessionActionGrid actions={actions} isChild={isChild} onClose={handleClose} />}
      {sessionId && (
        <SessionDetailsCard
          sessionId={sessionId}
          directory={directory}
          remote={remote}
          isChild={isChild}
          onOpenModelPicker={handleOpenModelPicker}
          onOpenUsage={handleOpenUsage}
        />
      )}
      {mediaSlot}
      {toolsSlot}
      <SessionSheetToggles />
      {!isChild && actions && (
        <div className="flex flex-col">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setDeleteOpen(true)}
            className="min-h-11 justify-start text-destructive hover:text-destructive"
          >
            <Trash2 aria-hidden="true" />
            Delete session
          </Button>
          <DeleteSessionDialog
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            onConfirm={() => void handleDelete()}
            onCancel={() => setDeleteOpen(false)}
            isDeleting={deleting}
          />
        </div>
      )}
    </div>
  ) : (
    <div className="flex min-w-0 flex-col gap-4">
      {hero}
      {actions && <SessionActionGrid actions={actions} isChild={isChild} onClose={handleClose} />}
      <InfoRow
        label="Server"
        value={remote ? serverName || 'Remote server' : 'Local'}
        leading={remote ? <Server className="mt-0.5 h-3.5 w-3.5 shrink-0 text-highlight" /> : undefined}
      />
      <InfoRow label="Project" value={project} />
      {branch ? <InfoRow label="Branch" value={branch} mono /> : null}
      {directory ? <InfoRow label="Directory" value={directory} mono /> : null}
    </div>
  )

  if (isMobile) {
    return (
      <BottomSheet
        isOpen={open}
        onClose={handleClose}
        ariaLabel="Session details"
        dismissible={!saving}
      >
        <BottomSheetHeader title="Session details" />
        <BottomSheetContent>{body}</BottomSheetContent>
      </BottomSheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Session details</DialogTitle>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  )
}
