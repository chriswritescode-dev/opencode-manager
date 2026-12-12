import { useRef, useState, type ChangeEvent } from 'react'
import { Camera, ClipboardPaste, FileText, Image as ImageIcon, Plus, Target } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { showToast } from '@/lib/toast'

interface ComposerPlusMenuProps {
  goalArmed: boolean
  goalDisabled: boolean
  showGoal: boolean
  onToggleGoal: () => void
  onFiles: (files: File[]) => void
  acceptedFileTypes: string
  onOpenChange?: (open: boolean) => void
}

const menuItemClassName = 'flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-foreground hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed'

export function ComposerPlusMenu({
  goalArmed,
  goalDisabled,
  showGoal,
  onToggleGoal,
  onFiles,
  acceptedFileTypes,
  onOpenChange,
}: ComposerPlusMenuProps) {
  const [open, setOpen] = useState(false)
  const cameraRef = useRef<HTMLInputElement>(null)
  const photosRef = useRef<HTMLInputElement>(null)
  const filesRef = useRef<HTMLInputElement>(null)
  const canPasteImage = Boolean(navigator.clipboard?.read)

  const setMenuOpen = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    setMenuOpen(false)
    if (files.length > 0) onFiles(files)
  }

  const handlePasteImage = async () => {
    if (!navigator.clipboard?.read) return
    setMenuOpen(false)
    try {
      const clipboardItems = await navigator.clipboard.read()
      const files: File[] = []
      for (const item of clipboardItems) {
        for (const type of item.types) {
          if (!type.startsWith('image/')) continue
          const blob = await item.getType(type)
          files.push(new File([blob], `pasted-${Date.now()}.${type.split('/')[1]}`, { type }))
        }
      }
      if (files.length === 0) {
        showToast.info('No image on the clipboard')
        return
      }
      onFiles(files)
    } catch {
      showToast.error('Could not read the clipboard')
    }
  }

  return (
    <Popover open={open} onOpenChange={setMenuOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Attach image or PDF"
          title="Attach image or PDF"
          onMouseDown={(event) => event.preventDefault()}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground active:bg-accent"
        >
          <Plus className="h-5 w-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        collisionPadding={8}
        className="w-56 p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <button
          type="button"
          role="menuitem"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => cameraRef.current?.click()}
          className={menuItemClassName}
        >
          <Camera className="h-4 w-4" />
          Camera
        </button>
        <button
          type="button"
          role="menuitem"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => photosRef.current?.click()}
          className={menuItemClassName}
        >
          <ImageIcon className="h-4 w-4" />
          Photos
        </button>
        <button
          type="button"
          role="menuitem"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => filesRef.current?.click()}
          className={menuItemClassName}
        >
          <FileText className="h-4 w-4" />
          Files
        </button>
        {canPasteImage && (
          <button
            type="button"
            role="menuitem"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              void handlePasteImage()
            }}
            className={menuItemClassName}
          >
            <ClipboardPaste className="h-4 w-4" />
            Paste image
          </button>
        )}
        {showGoal && (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={goalArmed}
            disabled={goalDisabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onToggleGoal()
              setMenuOpen(false)
            }}
            className={menuItemClassName}
          >
            <Target className="h-4 w-4" />
            Goal mode
          </button>
        )}
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFileChange} />
        <input ref={photosRef} type="file" accept="image/*" multiple className="hidden" onChange={handleFileChange} />
        <input ref={filesRef} type="file" accept={acceptedFileTypes} multiple className="hidden" onChange={handleFileChange} />
      </PopoverContent>
    </Popover>
  )
}
