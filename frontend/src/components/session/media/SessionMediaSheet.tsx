import { useMemo, useRef, useState } from 'react'
import {
  Download,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Video,
  X,
} from 'lucide-react'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MarkdownRenderer } from '@/components/file-browser/MarkdownRenderer'
import { saveFileFromUrl } from '@/lib/download'
import { cn } from '@/lib/utils'
import {
  groupByMonth,
  waveformBars,
  type SessionFileItem,
  type SessionLinkItem,
  type SessionMediaItem,
  type SessionMediaKind,
} from './sessionMediaIndex'
import { FullscreenMediaViewer } from './FullscreenMediaViewer'
import { useSessionMediaIndex } from './useSessionMediaIndex'

type MediaTab = 'media' | 'files' | 'links'

const MEDIA_TABS: readonly MediaTab[] = ['media', 'files', 'links']

const SWIPE_COMMIT_PX = 60

const KIND_LABELS: Record<SessionMediaKind, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
}

function formatMediaDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const minutes = Math.floor(total / 60)
  const remainder = total % 60
  return `${minutes}:${remainder.toString().padStart(2, '0')}`
}

function isTextMime(mime: string): boolean {
  return mime.startsWith('text/')
    || mime === 'application/json'
    || mime.endsWith('+json')
    || mime === 'application/xml'
    || mime === 'application/javascript'
}

function isMarkdownItem(item: SessionFileItem): boolean {
  return item.mime === 'text/markdown'
    || item.name.toLowerCase().endsWith('.md')
    || item.name.toLowerCase().endsWith('.mdx')
}

function decodeDataText(dataUrl: string): string | undefined {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return undefined
  const metadata = dataUrl.slice(5, comma)
  const payload = dataUrl.slice(comma + 1)
  try {
    if (metadata.includes(';base64')) {
      const binary = atob(payload)
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
      return new TextDecoder().decode(bytes)
    }
    return decodeURIComponent(payload)
  } catch {
    return undefined
  }
}

function WaveformArt({ seed, className }: { seed: string; className?: string }) {
  const bars = waveformBars(seed, 9)
  return (
    <div aria-hidden="true" className={cn('flex size-full items-center justify-center gap-1 bg-muted', className)}>
      {bars.map((height, index) => (
        <span
          key={index}
          style={{ height: `${Math.round(height * 100)}%` }}
          className="w-1 rounded-full bg-muted-foreground/60"
        />
      ))}
    </div>
  )
}

function MediaSurface({ item }: { item: SessionMediaItem }) {
  const [duration, setDuration] = useState<number | undefined>(undefined)

  const readDuration = (element: HTMLMediaElement) => {
    if (Number.isFinite(element.duration)) setDuration(element.duration)
  }

  return (
    <span className="relative block size-full">
      {item.kind === 'image' && (
        <img src={item.src} alt={item.name} loading="lazy" className="size-full object-cover" />
      )}
      {item.kind === 'video' && (
        <video
          src={item.src}
          preload="metadata"
          muted
          playsInline
          onLoadedMetadata={(event) => readDuration(event.currentTarget)}
          className="size-full object-cover"
        />
      )}
      {item.kind === 'audio' && (
        <>
          <WaveformArt seed={item.id} />
          <audio
            src={item.src}
            preload="metadata"
            onLoadedMetadata={(event) => readDuration(event.currentTarget)}
            className="sr-only"
          />
        </>
      )}
      {duration !== undefined && (
        <span className="absolute bottom-1 right-1 rounded-md bg-background/80 px-1 text-2xs font-medium text-foreground">
          {formatMediaDuration(duration)}
        </span>
      )}
    </span>
  )
}

function MediaGridTile({ item, onOpen }: { item: SessionMediaItem; onOpen?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${item.name}`}
      className="relative aspect-square overflow-hidden rounded-xl border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MediaSurface item={item} />
    </button>
  )
}

function MediaListRow({ item, onOpen }: { item: SessionMediaItem; onOpen?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${item.name}`}
      className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-border bg-card p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="relative size-11 shrink-0 overflow-hidden rounded-lg">
        <MediaSurface item={item} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground">{item.name}</span>
        <span className="block text-xs text-muted-foreground">{KIND_LABELS[item.kind]} · {item.origin}</span>
      </span>
    </button>
  )
}

function FileViewer({ item, text }: { item: SessionFileItem; text: string }) {
  const markdown = isMarkdownItem(item)
  const [mode, setMode] = useState<'preview' | 'source'>('preview')
  const [wrap, setWrap] = useState(true)

  return (
    <div className="mt-2 rounded-lg border border-border bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-border px-2 py-1">
        <span className="text-xs text-muted-foreground">{markdown ? 'Markdown' : 'Text'}</span>
        <div className="flex items-center gap-1">
          {markdown && (
            <>
              <Button
                type="button"
                size="sm"
                variant={mode === 'preview' ? 'secondary' : 'ghost'}
                className="min-h-11"
                aria-pressed={mode === 'preview'}
                onClick={() => setMode('preview')}
              >
                Preview
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === 'source' ? 'secondary' : 'ghost'}
                className="min-h-11"
                aria-pressed={mode === 'source'}
                onClick={() => setMode('source')}
              >
                Source
              </Button>
            </>
          )}
          {(!markdown || mode === 'source') && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="min-h-11"
              aria-pressed={wrap}
              onClick={() => setWrap((current) => !current)}
            >
              {wrap ? 'No wrap' : 'Wrap'}
            </Button>
          )}
        </div>
      </div>
      {markdown && mode === 'preview' ? (
        <div className="max-h-80 overflow-auto">
          <MarkdownRenderer content={text} />
        </div>
      ) : (
        <pre className={cn(
          'max-h-80 overflow-auto p-3 text-xs text-foreground',
          wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
        )}>
          {text}
        </pre>
      )}
    </div>
  )
}

function FileRow({
  item,
  layout = 'list',
  onOpenPath,
}: {
  item: SessionFileItem
  layout?: 'list' | 'grid'
  onOpenPath?: (path: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const dataUrl = item.dataUrl
  const downloadUrl = dataUrl ?? item.url
  const filePath = item.path
  const text = useMemo(
    () => (dataUrl && isTextMime(item.mime) ? decodeDataText(dataUrl) : undefined),
    [dataUrl, item.mime],
  )
  const Icon = item.mime.startsWith('image/') ? ImageIcon : item.mime.startsWith('video/') ? Video : FileText

  const action = text !== undefined ? (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="min-h-11"
      aria-expanded={expanded}
      onClick={() => setExpanded((current) => !current)}
    >
      View
    </Button>
  ) : filePath !== undefined && onOpenPath ? (
    <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={() => onOpenPath(filePath)}>
      Open
    </Button>
  ) : downloadUrl ? (
    <Button
      type="button"
      size="icon-lg"
      variant="ghost"
      className="min-h-11 min-w-11"
      aria-label={`Download ${item.name}`}
      onClick={() => void saveFileFromUrl(downloadUrl, item.name)}
    >
      <Download aria-hidden="true" />
    </Button>
  ) : null

  if (layout === 'grid') {
    return (
      <div className={cn(
        'flex flex-col rounded-xl border border-border bg-card p-3',
        expanded && 'col-span-2',
      )}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex size-9 items-center justify-center rounded-lg bg-muted">
            <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
          </span>
          {action}
        </div>
        <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {item.mime || 'File'} · {item.origin}
        </p>
        {expanded && text !== undefined && <FileViewer item={item} text={text} />}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex min-h-11 items-center gap-2 p-2">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-foreground">{item.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {item.mime || 'File'} · {item.origin}
          </p>
        </div>
        {action}
      </div>
      {expanded && text !== undefined && <FileViewer item={item} text={text} />}
    </div>
  )
}

function LinkRow({ item, layout = 'list' }: { item: SessionLinkItem; layout?: 'list' | 'grid' }) {
  if (layout === 'grid') {
    return (
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-24 flex-col justify-between gap-2 rounded-xl border border-border bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex size-9 items-center justify-center rounded-lg bg-muted">
          <Link2 aria-hidden="true" className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">{item.host}</span>
          <span className="block truncate text-xs text-muted-foreground">{item.origin}</span>
        </span>
      </a>
    )
  }

  return (
    <a
      href={item.url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Link2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{item.host} · {item.origin}</span>
    </a>
  )
}

function EmptyState({ label }: { label: string }) {
  return <p className="py-8 text-center text-sm text-muted-foreground">{label}</p>
}

export interface SessionMediaSheetProps {
  open: boolean
  onClose: () => void
  sessionId: string
  directory: string
  revertMessageID?: string
  onOpenPath?: (path: string) => void
}

export function SessionMediaSheet({
  open,
  onClose,
  sessionId,
  directory,
  revertMessageID,
  onOpenPath,
}: SessionMediaSheetProps) {
  const [tab, setTab] = useState<MediaTab>('media')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
  const swipeCommittedRef = useRef(false)
  const { index, isBackfilling, capped, backfillError, retryBackfill } = useSessionMediaIndex(
    sessionId,
    directory,
    open,
    revertMessageID,
  )

  const mediaPositions = useMemo(
    () => new Map(index.media.map((item, position) => [item.id, position])),
    [index.media],
  )
  const monthGroups = useMemo(() => groupByMonth(index.media, Date.now()), [index.media])

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    swipeCommittedRef.current = false
    pointerStart.current = { x: event.clientX, y: event.clientY }
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStart.current
    pointerStart.current = null
    if (!start) return
    const deltaX = event.clientX - start.x
    const deltaY = event.clientY - start.y
    if (Math.abs(deltaX) < SWIPE_COMMIT_PX || Math.abs(deltaX) <= Math.abs(deltaY)) return
    swipeCommittedRef.current = true
    const current = MEDIA_TABS.indexOf(tab)
    const next = deltaX < 0 ? Math.min(current + 1, MEDIA_TABS.length - 1) : Math.max(current - 1, 0)
    setTab(MEDIA_TABS[next])
  }

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!swipeCommittedRef.current) return
    swipeCommittedRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <>
      <BottomSheet
        isOpen={open}
        onClose={onClose}
        heightClass="h-[100dvh]"
        ariaLabel="Session media"
      >
        <div className="flex items-center gap-2 px-4 pb-2">
          <h2 className="flex-1 text-lg font-semibold text-foreground">Media</h2>
          <Button
            type="button"
            size="icon-lg"
            variant="ghost"
            className="min-h-11 min-w-11"
            aria-label="Close media"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        {isBackfilling && (
          <div role="status" className="border-y border-border bg-card px-4 py-2 text-xs text-muted-foreground">
            Loading older media
          </div>
        )}
        {capped && (
          <div role="status" className="border-y border-border bg-card px-4 py-2 text-xs text-muted-foreground">
            Showing the newest media
          </div>
        )}
        {backfillError && (
          <div role="status" className="flex items-center justify-between gap-2 border-y border-border bg-card px-4 py-2 text-xs text-muted-foreground">
            <span>Could not load older media</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="min-h-11"
              onClick={retryBackfill}
            >
              Retry
            </Button>
          </div>
        )}
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value === 'files' || value === 'links' ? value : 'media')}
          className="flex min-h-0 flex-1 flex-col pt-2"
        >
          <div className="flex items-center gap-2 px-4 pb-2">
            <TabsList className="grid h-auto flex-1 grid-cols-3">
              <TabsTrigger value="media" className="min-h-11">Media</TabsTrigger>
              <TabsTrigger value="files" className="min-h-11">Files</TabsTrigger>
              <TabsTrigger value="links" className="min-h-11">Links</TabsTrigger>
            </TabsList>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-lg"
                variant={view === 'grid' ? 'secondary' : 'ghost'}
                className="min-h-11 min-w-11"
                aria-label="Grid view"
                aria-pressed={view === 'grid'}
                onClick={() => setView('grid')}
              >
                <LayoutGrid aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon-lg"
                variant={view === 'list' ? 'secondary' : 'ghost'}
                className="min-h-11 min-w-11"
                aria-label="List view"
                aria-pressed={view === 'list'}
                onClick={() => setView('list')}
              >
                <List aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div
            role="group"
            aria-label="Media content"
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              pointerStart.current = null
            }}
            onClickCapture={handleClickCapture}
            className="min-h-0 flex-1 touch-pan-y overflow-y-auto px-4 pb-safe"
          >
            <TabsContent value="media" className="mt-0">
              {index.media.length === 0 ? (
                <EmptyState label="No media yet" />
              ) : monthGroups.map((group) => (
                <section key={group.label} className="pb-4">
                  <h3 className="pb-2 text-xs font-medium text-muted-foreground">{group.label}</h3>
                  {view === 'grid' ? (
                    <div className="grid grid-cols-3 gap-1">
                      {group.items.map((item) => (
                        <MediaGridTile
                          key={item.id}
                          item={item}
                          onOpen={() => setViewerIndex(mediaPositions.get(item.id) ?? 0)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {group.items.map((item) => (
                        <MediaListRow
                          key={item.id}
                          item={item}
                          onOpen={() => setViewerIndex(mediaPositions.get(item.id) ?? 0)}
                        />
                      ))}
                    </div>
                  )}
                </section>
              ))}
            </TabsContent>
            <TabsContent value="files" className="mt-0">
              {index.files.length === 0 ? (
                <EmptyState label="No files yet" />
              ) : view === 'grid' ? (
                <div className="grid grid-cols-2 gap-2">
                  {index.files.map((item) => (
                    <FileRow key={item.id} item={item} layout="grid" onOpenPath={onOpenPath} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {index.files.map((item) => (
                    <FileRow key={item.id} item={item} onOpenPath={onOpenPath} />
                  ))}
                </div>
              )}
            </TabsContent>
            <TabsContent value="links" className="mt-0">
              {index.links.length === 0 ? (
                <EmptyState label="No links yet" />
              ) : view === 'grid' ? (
                <div className="grid grid-cols-2 gap-2">
                  {index.links.map((item) => (
                    <LinkRow key={item.id} item={item} layout="grid" />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {index.links.map((item) => (
                    <LinkRow key={item.id} item={item} />
                  ))}
                </div>
              )}
            </TabsContent>
          </div>
        </Tabs>
      </BottomSheet>
      <FullscreenMediaViewer
        open={viewerIndex !== null}
        items={index.media}
        initialIndex={viewerIndex ?? 0}
        sessionId={sessionId}
        onClose={() => setViewerIndex(null)}
        onAddedToPrompt={onClose}
      />
    </>
  )
}
