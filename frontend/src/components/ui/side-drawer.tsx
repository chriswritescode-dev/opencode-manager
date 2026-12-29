import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { MODAL_TRANSITION_MS } from '@/lib/utils'
import { X } from 'lucide-react'
import { useRestoreFocusOnClose } from '@/hooks/useRestoreFocusOnClose'
import { SpeechToggleButton } from '@/components/message/SpeechToggleButton'
import { useSpeechSurface, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'

const openDrawerStack: symbol[] = []

interface SideDrawerSpeechState {
  surfaceId: string
  getContainer: () => HTMLElement | null
  requireSession: boolean
}

const SideDrawerSpeechContext = createContext<SideDrawerSpeechState | null>(null)

export interface SideDrawerProps {
  isOpen: boolean
  onClose: () => void
  side?: 'left' | 'right'
  widthClass?: string
  className?: string
  children: React.ReactNode
  ariaLabel?: string
  disableSpeech?: boolean
  enableSpeechOutsideSession?: boolean
}

export function SideDrawer({
  isOpen,
  onClose,
  side = 'right',
  widthClass = 'w-[min(85vw,320px)]',
  className,
  children,
  ariaLabel,
  disableSpeech = false,
  enableSpeechOutsideSession = false,
}: SideDrawerProps) {
  const [shouldRender, setShouldRender] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const speechSurfaceId = `side-drawer-${useId()}`
  const inSession = useSpeechSurfaceStore((state) => state.inSessionCount > 0)
  const speechEnabled =
    isOpen && !disableSpeech && (enableSpeechOutsideSession || inSession)

  useSpeechSurface({
    id: speechSurfaceId,
    getElement: () => panelRef.current,
    mode: 'overlay',
    priority: 70,
    modal: true,
    enabled: speechEnabled,
  })

  useRestoreFocusOnClose(isOpen, panelRef)

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true)
    } else {
      const timer = setTimeout(() => setShouldRender(false), MODAL_TRANSITION_MS)
      return () => clearTimeout(timer)
    }
  }, [isOpen])

  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return

    const token = Symbol('side-drawer')
    openDrawerStack.push(token)

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || openDrawerStack.at(-1) !== token) return
      e.preventDefault()
      onCloseRef.current()
    }

    document.addEventListener('keydown', handleEscape)
    document.body.style.overflow = 'hidden'

    return () => {
      document.removeEventListener('keydown', handleEscape)
      openDrawerStack.splice(openDrawerStack.indexOf(token), 1)
      if (openDrawerStack.length === 0) {
        document.body.style.overflow = 'unset'
      }
    }
  }, [isOpen])

  if (!isOpen && !shouldRender) return null

  return (
    <div
      className="fixed inset-0 z-50"
      style={{
        opacity: isOpen ? 1 : 0,
        pointerEvents: isOpen ? 'auto' : 'none',
        transition: `opacity ${MODAL_TRANSITION_MS}ms ease-out`,
      }}
    >
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        className={cn(
          'fixed top-0 bottom-0 bg-background border-l border-border pt-safe flex flex-col z-50',
          side === 'right' ? 'right-0' : 'left-0',
          widthClass,
          className,
        )}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-state={isOpen ? 'open' : 'closed'}
      >
        <SideDrawerSpeechContext.Provider
          value={
            disableSpeech
              ? null
              : {
                  surfaceId: speechSurfaceId,
                  getContainer: () => panelRef.current,
                  requireSession: !enableSpeechOutsideSession,
                }
          }
        >
          {children}
        </SideDrawerSpeechContext.Provider>
      </div>
    </div>
  )
}

export interface SideDrawerHeaderProps {
  title: string
  onClose: () => void
  meta?: React.ReactNode
  actions?: React.ReactNode
}

export function SideDrawerHeader({ title, onClose, meta, actions }: SideDrawerHeaderProps) {
  const speech = useContext(SideDrawerSpeechContext)
  return (
    <div className="flex-shrink-0 border-b border-border bg-background px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="order-1 min-w-0 flex-1">
        <h2 className="truncate text-lg font-semibold text-foreground leading-none">{title}</h2>
        {meta ? <div className="mt-1 min-w-0">{meta}</div> : null}
      </div>
      {speech && (
        <SpeechToggleButton
          surfaceId={speech.surfaceId}
          getContainer={speech.getContainer}
          mode="overlay"
          requireSession={speech.requireSession}
          className="order-2 shrink-0 self-start rounded-sm p-1 sm:order-3 sm:self-center"
          iconClassName="w-5 h-5"
        />
      )}
      <button
        type="button"
        onClick={onClose}
        className="order-2 shrink-0 self-start text-muted-foreground hover:text-foreground hover:bg-muted transition-colors rounded-sm p-1 sm:order-3 sm:self-center"
        aria-label="Close"
      >
        <X className="w-5 h-5" />
      </button>
      {actions ? (
        <div
          data-slot="side-drawer-actions"
          className="order-3 flex shrink-0 basis-full items-center justify-end gap-1 sm:order-2 sm:basis-auto sm:justify-start"
        >
          {actions}
        </div>
      ) : null}
    </div>
  )
}

export interface SideDrawerContentProps {
  className?: string
  children: React.ReactNode
}

export function SideDrawerContent({ className, children }: SideDrawerContentProps) {
  return (
    <div className={cn('flex-1 overflow-auto min-h-0 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]', className)}>
      {children}
    </div>
  )
}
