import { Search, X } from 'lucide-react'

interface DrawerSearchPillProps {
  isOpen: boolean
  query: string
  onOpen: () => void
  onClose: () => void
  onQueryChange: (query: string) => void
}

export function DrawerSearchPill({
  isOpen,
  query,
  onOpen,
  onClose,
  onQueryChange,
}: DrawerSearchPillProps) {
  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label="Search sessions"
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Search className="size-5" aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <input
        autoFocus
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          onClose()
        }}
        enterKeyHint="search"
        autoComplete="off"
        name="drawer-session-search"
        aria-label="Search sessions"
        placeholder="Search sessions..."
        className="h-11 min-w-0 flex-1 rounded-full bg-accent px-4 text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
      />
      <button
        type="button"
        onClick={onClose}
        aria-label="Cancel search"
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="size-5" aria-hidden="true" />
      </button>
    </div>
  )
}
