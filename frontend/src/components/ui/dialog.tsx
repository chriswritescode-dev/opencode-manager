import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import { useSwipeBack } from '@/hooks/useMobile'
import { useVisualViewport } from '@/hooks/useVisualViewport'
import { useOverlayReturnFocus } from '@/hooks/useOverlayReturnFocus'
import { isTtsChromeEvent } from '@/lib/domTargets'
import { SpeechToggleButton } from '@/components/message/SpeechToggleButton'
import { useSpeechSurface, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'

const DialogOpenContext = React.createContext<boolean>(true)
const DialogCloseAutoFocusContext = React.createContext<((event: Event) => void) | null>(null)

function Dialog({ open, ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const { handleCloseAutoFocus } = useOverlayReturnFocus(open)

  return (
    <DialogOpenContext.Provider value={open ?? true}>
      <DialogCloseAutoFocusContext.Provider value={handleCloseAutoFocus}>
        <DialogPrimitive.Root open={open} {...props} />
      </DialogCloseAutoFocusContext.Provider>
    </DialogOpenContext.Provider>
  )
}

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-[70] bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

interface DialogContentProps
  extends Omit<React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'onOpenChange'> {
  hideCloseButton?: boolean
  fullscreen?: boolean
  mobileFullscreen?: boolean
  mobileSwipeToClose?: boolean
  keyboardAware?: boolean
  canSwipeBack?: () => boolean
  onSwipeBack?: () => void
  onOpenChange?: (open: boolean) => void
  overlayClassName?: string
  disableSpeech?: boolean
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, children, hideCloseButton, fullscreen, mobileFullscreen, mobileSwipeToClose, keyboardAware, canSwipeBack, onSwipeBack, overlayClassName, style, onCloseAutoFocus, onEscapeKeyDown, disableSpeech, onPointerDownOutside, onInteractOutside, onFocusOutside, ...props }, ref) => {
  const isMobileFullscreenMode = fullscreen || mobileFullscreen
  const isDialogOpen = React.useContext(DialogOpenContext)
  const speechSurfaceId = `dialog-${React.useId()}`
  const inSession = useSpeechSurfaceStore((state) => state.inSessionCount > 0)
  const restoreFocusOnClose = React.useContext(DialogCloseAutoFocusContext)
  const handleCloseAutoFocus = (event: Event) => {
    onCloseAutoFocus?.(event)
    if (event.defaultPrevented) return
    restoreFocusOnClose?.(event)
  }
  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    onEscapeKeyDown?.(event)
    if (event.target instanceof Element && event.target.matches('[role="combobox"][aria-expanded="true"]')) {
      event.preventDefault()
    }
  }
  const [isMobile, setIsMobile] = React.useState(() => 'window' in globalThis ? window.innerWidth < 768 : false)
  const shouldEnableMobileSwipe = mobileSwipeToClose !== false && isMobile && isDialogOpen
  const shouldAnimateSwipe = shouldEnableMobileSwipe && isMobileFullscreenMode
  const { keyboardHeight } = useVisualViewport({ enabled: keyboardAware === true && isDialogOpen })
  const [swipeContainer, setSwipeContainer] = React.useState<HTMLDivElement | null>(null)
  const closeTriggerRef = React.useRef<HTMLButtonElement>(null)

  useSpeechSurface({
    id: speechSurfaceId,
    getElement: () => swipeContainer,
    mode: 'overlay',
    priority: 80,
    modal: true,
    enabled: isDialogOpen && !disableSpeech && !fullscreen && inSession,
  })
  
  const combinedRef = React.useCallback((node: HTMLDivElement | null) => {
    setSwipeContainer(node)
    if (ref === null) return
    if ('current' in ref) {
      ref.current = node
    } else {
      ref(node)
    }
  }, [ref])
  
  React.useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])
  const { bind: swipeBind, swipeStyles } = useSwipeBack(
    () => closeTriggerRef.current?.click(),
    { enabled: shouldEnableMobileSwipe, canBack: canSwipeBack, onBack: onSwipeBack }
  )
  
  React.useEffect(() => {
    if (shouldEnableMobileSwipe) {
      return swipeBind(swipeContainer)
    }
    return undefined
  }, [shouldEnableMobileSwipe, swipeBind, swipeContainer])
  
  const baseStyle = isMobileFullscreenMode
    ? { paddingTop: 'var(--safe-area-top)' }
    : undefined

  const mergedStyle = {
    ...baseStyle,
    ...style,
    ...(shouldAnimateSwipe ? swipeStyles : undefined),
    ...(keyboardAware && keyboardHeight > 0 ? { paddingBottom: `${keyboardHeight}px` } : undefined),
  }

  return (
    <DialogPortal>
      {!fullscreen && <DialogOverlay className={overlayClassName} />}
      <DialogPrimitive.Content
        ref={combinedRef}
        autoFocus={false}
        aria-describedby={undefined}
        className={cn(
          "fixed z-[70] grid gap-4 border-0 sm:border bg-background shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          fullscreen
            ? "inset-0 w-full h-full max-w-none max-h-none p-0 rounded-none"
            : mobileFullscreen
              ? "inset-0 w-full h-full max-w-none max-h-none p-0 rounded-none sm:inset-auto sm:left-[50%] sm:bottom-auto sm:w-[90%] sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-0 sm:rounded-lg sm:top-[8%] sm:p-6"
              : "left-[50%] top-[50%] w-[90%] max-w-lg translate-x-[-50%] translate-y-[-50%] p-6 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg",
          className
        )}
        style={Object.keys(mergedStyle).length > 0 ? mergedStyle : undefined}
        {...props}
        onCloseAutoFocus={handleCloseAutoFocus}
        onEscapeKeyDown={handleEscapeKeyDown}
        onPointerDownOutside={(event) => {
          if (isTtsChromeEvent(event)) {
            event.preventDefault()
            return
          }
          onPointerDownOutside?.(event)
        }}
        onInteractOutside={(event) => {
          if (isTtsChromeEvent(event)) {
            event.preventDefault()
            return
          }
          onInteractOutside?.(event)
        }}
        onFocusOutside={(event) => {
          if (isTtsChromeEvent(event)) {
            event.preventDefault()
            return
          }
          onFocusOutside?.(event)
        }}
      >
        {children}
        {shouldEnableMobileSwipe && (
          <DialogPrimitive.Close
            ref={closeTriggerRef}
            className="sr-only"
            aria-label="Dismiss dialog"
            data-swipe-close-trigger
          />
        )}
        {!disableSpeech && !fullscreen && (
          <div
            className={cn('absolute z-10', hideCloseButton ? 'right-12' : 'right-11')}
            style={mobileFullscreen ? { top: 'calc(var(--safe-area-top) + 0.75rem)' } : { top: '0.75rem' }}
          >
            <SpeechToggleButton
              surfaceId={speechSurfaceId}
              getContainer={() => swipeContainer}
              mode="overlay"
              className="h-7 w-7 rounded-sm opacity-75 hover:opacity-100"
            />
          </div>
        )}
        {!hideCloseButton && !fullscreen && (
          <DialogPrimitive.Close 
            className="absolute right-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground after:absolute after:-inset-2 after:content-[''] pointer-coarse:after:-inset-3.5"
            style={mobileFullscreen ? {
              top: 'calc(var(--safe-area-top) + 1rem)',
            } : { top: '1rem' }}
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left min-w-0",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-row sm:flex-row sm:justify-end sm:space-x-2 gap-2",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
