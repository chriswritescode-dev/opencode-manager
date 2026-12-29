import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Content as DialogContent,
  Overlay as DialogOverlay,
  Portal as DialogPortal,
  Root as DialogRoot,
  Title as DialogTitle,
} from '@radix-ui/react-dialog'
import { cn } from '@/lib/utils'
import { MODAL_TRANSITION_MS } from '@/lib/utils'
import { useSwipeDismiss } from '@/hooks/useMobile'
import { useOverlayReturnFocus } from '@/hooks/useOverlayReturnFocus'
import { isTtsChromeEvent } from '@/lib/domTargets'
import { SpeechToggleButton } from '@/components/message/SpeechToggleButton'
import { useSpeechSurface, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'

export interface BottomSheetProps {
  isOpen: boolean
  onClose: () => void
  heightClass?: string
  className?: string
  children: React.ReactNode
  ariaLabel?: string
  dismissible?: boolean
  disableSpeech?: boolean
}

export function BottomSheet({
  isOpen,
  onClose,
  heightClass = 'h-[70dvh]',
  className,
  children,
  ariaLabel,
  dismissible = true,
  disableSpeech = false,
}: BottomSheetProps) {
  const [shouldRender, setShouldRender] = useState(false)
  const { handleCloseAutoFocus } = useOverlayReturnFocus(isOpen)
  const panelRef = useRef<HTMLDivElement>(null)
  const [panelElement, setPanelElement] = useState<HTMLDivElement | null>(null)
  const setPanelRef = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node
    setPanelElement(node)
  }, [])
  const speechSurfaceId = `bottom-sheet-${useId()}`
  const inSession = useSpeechSurfaceStore((state) => state.inSessionCount > 0)

  useSpeechSurface({
    id: speechSurfaceId,
    getElement: () => panelElement,
    mode: 'overlay',
    priority: 80,
    modal: true,
    enabled: isOpen && !disableSpeech && inSession,
  })

  const { bind, swipeStyles } = useSwipeDismiss(onClose, {
    enabled: isOpen && dismissible,
    threshold: 60,
  })

  useEffect(() => {
    return bind(panelElement)
  }, [bind, panelElement])

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true)
    } else {
      const timer = setTimeout(() => setShouldRender(false), MODAL_TRANSITION_MS)
      return () => clearTimeout(timer)
    }
  }, [isOpen])

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) onClose()
  }

  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    panelRef.current?.focus({ preventScroll: true })
  }

  if (!isOpen && !shouldRender) return null

  const sheet = (
    <DialogRoot open={isOpen} onOpenChange={handleOpenChange}>
      <DialogPortal forceMount>
        <div
          className="fixed inset-0 z-[70]"
          style={{
            opacity: isOpen ? 1 : 0,
            pointerEvents: isOpen ? 'auto' : 'none',
            transition: `opacity ${MODAL_TRANSITION_MS}ms ease-out`,
          }}
        >
          <DialogOverlay
            forceMount
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
          />
          <DialogContent
            ref={setPanelRef}
            forceMount
            aria-modal="true"
            aria-describedby={undefined}
            tabIndex={-1}
            onOpenAutoFocus={handleOpenAutoFocus}
            onCloseAutoFocus={handleCloseAutoFocus}
            onPointerDownOutside={(event) => {
              if (isTtsChromeEvent(event)) event.preventDefault()
            }}
            onInteractOutside={(event) => {
              if (isTtsChromeEvent(event)) event.preventDefault()
            }}
            onFocusOutside={(event) => {
              if (isTtsChromeEvent(event)) event.preventDefault()
            }}
            className={cn(
              'fixed inset-x-0 bottom-0 flex flex-col bg-background rounded-t-2xl border-t border-border focus:outline-none',
              heightClass,
              className,
            )}
            style={swipeStyles}
          >
            <DialogTitle className="sr-only">{ariaLabel}</DialogTitle>
            <div className="relative flex w-full items-center justify-center pt-3 pb-2">
              <div className="w-9 h-1 rounded-full bg-muted-foreground/30" />
              {!disableSpeech && (
                <SpeechToggleButton
                  surfaceId={speechSurfaceId}
                  getContainer={() => panelElement}
                  mode="overlay"
                  className="absolute right-3 top-1/2 -translate-y-1/2 h-8 w-8 rounded-full"
                />
              )}
            </div>
            {children}
          </DialogContent>
        </div>
      </DialogPortal>
    </DialogRoot>
  )

  return sheet
}

export interface BottomSheetHeaderProps {
  title?: string
  children?: React.ReactNode
  className?: string
}

export function BottomSheetHeader({ title, children, className }: BottomSheetHeaderProps) {
  return (
    <div className={cn('flex-shrink-0 border-b border-border bg-background px-4 py-3', className)}>
      {title && (
        <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      )}
      {children}
    </div>
  )
}

export interface BottomSheetContentProps {
  className?: string
  children: React.ReactNode
}

export function BottomSheetContent({ className, children }: BottomSheetContentProps) {
  return (
    <div className={cn('flex-1 overflow-auto min-h-0 px-4 pt-3 pb-safe', className)}>
      {children}
    </div>
  )
}
