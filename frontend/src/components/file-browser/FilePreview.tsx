import { useState, useCallback, useId, useRef, useEffect, memo } from 'react'
import { Button } from '@/components/ui/button'
import { SpeechToggleButton } from '@/components/message/SpeechToggleButton'
import { useSpeechSurface, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'
import { Download, X, Edit3, Save, X as XIcon, WrapText, Eye, Code, ExternalLink, Maximize2 } from 'lucide-react'
import type { FileInfo } from '@/types/files'
import { getFileApiUrl } from '@/api/files'
import { saveFileFromUrl } from '@/lib/download'
import { VirtualizedTextView, type VirtualizedTextViewHandle } from '@/components/ui/virtualized-text-view'
import { SandboxedHtmlFrame } from '@/components/ui/sandboxed-html-frame'
import { MarkdownRenderer } from './MarkdownRenderer'


const VIRTUALIZATION_THRESHOLD_BYTES = 50_000
const MARKDOWN_PREVIEW_SIZE_LIMIT = 1_000_000
const MAX_INLINE_LINE_NODES = 2_000
const SUCCESS_TINT_BUTTON_CLASS = 'h-7 w-7 p-0 border border-success bg-success/10 text-success hover:bg-success/20 hover:text-success dark:hover:bg-success/20'
const DESTRUCTIVE_TINT_BUTTON_CLASS = 'h-7 w-7 p-0 border border-destructive bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive dark:hover:bg-destructive/20'

interface FilePreviewProps {
  file: FileInfo
  hideHeader?: boolean
  isMobileModal?: boolean
  onCloseModal?: () => void
  onFileSaved?: () => void
  initialLineNumber?: number
  onOpenFile?: (path: string) => void
  readOnly?: boolean
  rawFileUrl?: string
  resolveImageUrl?: (path: string) => string | null
  onDownload?: () => void
}

export const FilePreview = memo(function FilePreview({ file, hideHeader = false, isMobileModal = false, onCloseModal, onFileSaved, initialLineNumber, onOpenFile, readOnly = false, rawFileUrl, resolveImageUrl, onDownload }: FilePreviewProps) {
  const isMarkdownFile = file.name.toLowerCase().endsWith('.md') || file.name.toLowerCase().endsWith('.mdx') || file.mimeType === 'text/markdown'
  const isHtmlFile = /\.html?$/i.test(file.name) || file.mimeType === 'text/html'
  const hasRenderedPreview = isMarkdownFile || isHtmlFile
  const previewLabel = isHtmlFile ? 'HTML' : 'markdown'
  
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>('preview')
  const [editContent, setEditContent] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [hasVirtualizedChanges, setHasVirtualizedChanges] = useState(false)
  const [highlightedLine, setHighlightedLine] = useState<number | undefined>(initialLineNumber)
  const [lineWrap, setLineWrap] = useState(true)
  const [renderedPreview, setRenderedPreview] = useState(hasRenderedPreview)
  const [isLoadingAllContent, setIsLoadingAllContent] = useState(false)
  const [fullContentLoaded, setFullContentLoaded] = useState(false)
  const [fullContent, setFullContent] = useState<string | null>(null)
  const [localMdContent, setLocalMdContent] = useState<string | null>(null)
  const virtualizedRef = useRef<VirtualizedTextViewHandle>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const highlightedLineRef = useRef<HTMLSpanElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const isMobilePreview = isMobileModal || Boolean(onCloseModal)
  const [isFullscreen, setIsFullscreen] = useState(isMobilePreview)
  const isDesktopFullscreen = isFullscreen && !isMobilePreview
  const isOverlayPreview = isMobilePreview || isDesktopFullscreen
  const speechSurfaceId = `file-preview-${useId()}`
  const inSession = useSpeechSurfaceStore((state) => state.inSessionCount > 0)

  useSpeechSurface({
    id: speechSurfaceId,
    getElement: () => rootRef.current,
    mode: 'overlay',
    priority: 90,
    modal: true,
    enabled: isOverlayPreview && viewMode !== 'edit' && inSession,
  })
  
  const shouldVirtualize = !readOnly && file.size > VIRTUALIZATION_THRESHOLD_BYTES && !file.mimeType?.startsWith('image/')
  const isMarkdownTooLarge = file.size > MARKDOWN_PREVIEW_SIZE_LIMIT
  const showHtmlPreview = isHtmlFile && renderedPreview && viewMode !== 'edit'
  const effectiveRawFileUrl = rawFileUrl ?? getFileApiUrl(file.path, { params: { raw: true } })
  
  useEffect(() => {
    setFullContentLoaded(false)
    setRenderedPreview(hasRenderedPreview)
    setFullContent(null)
    setLocalMdContent(null)
  }, [file.path, hasRenderedPreview])
  
  useEffect(() => {
    if (shouldVirtualize && isMarkdownFile && renderedPreview && !isMarkdownTooLarge && !fullContentLoaded) {
      const loadContent = async () => {
        if (!virtualizedRef.current) return
        setIsLoadingAllContent(true)
        try {
          await virtualizedRef.current.loadAll()
          setFullContentLoaded(true)
        } catch {
          setFullContentLoaded(false)
        } finally {
          setIsLoadingAllContent(false)
        }
      }
      const timer = setTimeout(loadContent, 0)
      return () => clearTimeout(timer)
    }
  }, [shouldVirtualize, isMarkdownFile, renderedPreview, isMarkdownTooLarge, fullContentLoaded])
  
  

  useEffect(() => {
    if (initialLineNumber && contentRef.current && !shouldVirtualize) {
      const lineHeight = 20
      const scrollPosition = (initialLineNumber - 1) * lineHeight
      setHighlightedLine(initialLineNumber)
      setTimeout(() => {
        if (highlightedLineRef.current) {
          highlightedLineRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' })
        } else {
          contentRef.current?.scrollTo({ top: scrollPosition, behavior: 'smooth' })
        }
      }, 100)
      setTimeout(() => {
        setHighlightedLine(undefined)
      }, 3000)
    }
  }, [initialLineNumber, shouldVirtualize, file.content])
  
  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes'
    const k = 1024
    const sizes = ['Bytes', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
  }

  const formatDate = (date: Date) => {
    return new Date(date).toLocaleString()
  }

  const handleDownload = () => {
    if (onDownload) {
      onDownload()
      return
    }
    void saveFileFromUrl(getFileApiUrl(file.path, { params: { download: true } }), file.name)
  }

  const decodeBase64 = (base64: string): string => {
    try {
      const binaryString = atob(base64)
      const bytes = new Uint8Array(binaryString.length)
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i)
      }
      return new TextDecoder('utf-8').decode(bytes)
    } catch {
      throw new Error('Failed to decode base64 content')
    }
  }

  const saveFileContent = useCallback(async (content: string) => {
    const response = await fetch(getFileApiUrl(file.path), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'file', content }),
    })
    
    if (!response.ok) {
      throw new Error(`Save failed: ${response.statusText}`)
    }

    const event = new CustomEvent('fileSaved', { detail: { path: file.path, content } })
    window.dispatchEvent(event)
    onFileSaved?.()
  }, [file.path, onFileSaved])

  const handleEdit = () => {
    if (shouldVirtualize) {
      setViewMode('edit')
      const event = new CustomEvent('editModeChange', { detail: { isEditing: true } })
      window.dispatchEvent(event)
      return
    }
    
    try {
      const textContent = file.content ? decodeBase64(file.content) : ''
      const content = localMdContent ?? textContent
      setEditContent(content)
      setViewMode('edit')
      const event = new CustomEvent('editModeChange', { detail: { isEditing: true } })
      window.dispatchEvent(event)
    } catch (err) {
      console.error('Failed to load content for editing:', err)
    }
  }

  const handleSave = async () => {
    setIsSaving(true)
    try {
      await saveFileContent(editContent)
      if (isMarkdownFile) {
        setLocalMdContent(editContent)
      }
      setViewMode('preview')
      const editEvent = new CustomEvent('editModeChange', { detail: { isEditing: false } })
      window.dispatchEvent(editEvent)
    } catch (err) {
      console.error('Failed to save file:', err)
    } finally {
      setIsSaving(false)
    }
  }

  const handleCancel = () => {
    setEditContent('')
    setViewMode('preview')
    setHasVirtualizedChanges(false)
    const event = new CustomEvent('editModeChange', { detail: { isEditing: false } })
    window.dispatchEvent(event)
  }

  const handleVirtualizedSaveStateChange = useCallback((hasChanges: boolean) => {
    setHasVirtualizedChanges(hasChanges)
  }, [])

  const handleVirtualizedSave = useCallback(() => {
    setViewMode('preview')
    const editEvent = new CustomEvent('editModeChange', { detail: { isEditing: false } })
    window.dispatchEvent(editEvent)
    const event = new CustomEvent('fileSaved', { detail: { path: file.path } })
    window.dispatchEvent(event)
    onFileSaved?.()
  }, [file.path, onFileSaved])

  const persistMarkdownContent = useCallback(async (content: string, setContent: (content: string) => void) => {
    setContent(content)
    setEditContent(content)
    setIsSaving(true)
    try {
      await saveFileContent(content)
    } catch (err) {
      console.error('Failed to save markdown checkbox change:', err)
    } finally {
      setIsSaving(false)
    }
  }, [saveFileContent])

  const handleFullMarkdownContentChange = useCallback((content: string) => {
    void persistMarkdownContent(content, setFullContent)
  }, [persistMarkdownContent])

  const handleLocalMarkdownContentChange = useCallback((content: string) => {
    void persistMarkdownContent(content, setLocalMdContent)
  }, [persistMarkdownContent])

  const isTextFile = file.mimeType?.startsWith('text/') || 
    ['application/json', 'application/xml', 'text/javascript', 'text/typescript'].includes(file.mimeType || '')

  const renderContent = () => {
    if (file.mimeType?.startsWith('image/')) {
      return (
        <div className="flex justify-center p-4">
          <img 
            src={effectiveRawFileUrl}
            alt={file.name}
            className="max-w-full h-auto object-contain rounded"
          />
        </div>
      )
    }

    if (showHtmlPreview) {
      return <SandboxedHtmlFrame src={effectiveRawFileUrl} title={file.name} className="h-full" />
    }

    if (shouldVirtualize && isTextFile) {
      const showMarkdownPreview = isMarkdownFile && renderedPreview && viewMode !== 'edit'
      
      return (
        <>
          <div className={showMarkdownPreview && fullContentLoaded ? 'hidden' : 'h-full'}>
            <VirtualizedTextView
              ref={virtualizedRef}
              filePath={file.path}
              totalLines={file.totalLines}
              editable={viewMode === 'edit'}
              onSaveStateChange={handleVirtualizedSaveStateChange}
              onSave={handleVirtualizedSave}
              onContentLoaded={setFullContent}
              className="h-full"
              initialLineNumber={initialLineNumber}
              lineWrap={lineWrap}
            />
          </div>
          {showMarkdownPreview && (
            <>
              {isMarkdownTooLarge ? (
                <div className="flex flex-col items-center justify-center h-32 gap-2 text-muted-foreground">
                  <span>File too large for markdown preview (max 1MB)</span>
                  <Button variant="outline" size="sm" onClick={() => setRenderedPreview(false)}>
                    View raw
                  </Button>
                </div>
              ) : isLoadingAllContent || !fullContentLoaded ? (
                <div className="flex items-center justify-center h-32">
                  <div className="w-6 h-6 border-2 border-muted-foreground border-t-transparent rounded-full animate-spin" />
                </div>
              ) : fullContent ? (
                <MarkdownRenderer content={fullContent} onContentChange={readOnly ? undefined : handleFullMarkdownContentChange} filePath={file.path} onOpenFile={onOpenFile} resolveImageUrl={resolveImageUrl} />
              ) : null}
            </>
          )}
        </>
      )
    }

    if (file.content === undefined) {
      if (readOnly) {
        return (
          <div className="text-center text-muted-foreground py-8">
            File too large to preview inline — download to view content
          </div>
        )
      }
      return null
    }

    if (isTextFile) {
      if (viewMode === 'edit') {
        return (
          <textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            className={`text-[16px] bg-muted text-foreground p-2 rounded font-mono w-full resize-none focus:outline-none focus:ring-0 border-none block ${
              lineWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre overflow-x-auto'
            }`}
            style={{ minHeight: '95vh' }}
            placeholder="Edit file content..."
            autoFocus
            data-file-editor="true"
          />
        )
      }
      
      try {
        const textContent = decodeBase64(file.content)
        const displayContent = isMarkdownFile ? localMdContent ?? textContent : textContent
        if (!displayContent) {
          return (
            <div className="text-center text-muted-foreground py-8">
              {readOnly ? 'Empty file' : 'Empty file - click Edit to add content'}
            </div>
          )
        }
        
        if (isMarkdownFile && renderedPreview) {
          return <MarkdownRenderer content={displayContent} onContentChange={readOnly ? undefined : handleLocalMarkdownContentChange} filePath={file.path} onOpenFile={onOpenFile} resolveImageUrl={resolveImageUrl} />
        }
        
        const lines = displayContent.split('\n')
        if (readOnly && lines.length > MAX_INLINE_LINE_NODES) {
          const wrapClass = lineWrap
            ? 'whitespace-pre-wrap break-words overflow-x-hidden'
            : 'whitespace-pre overflow-x-auto'
          const targetIndex =
            highlightedLine !== undefined && highlightedLine >= 1 && highlightedLine <= lines.length
              ? highlightedLine - 1
              : -1
          if (targetIndex >= 0) {
            const before = targetIndex > 0 ? `${lines.slice(0, targetIndex).join('\n')}\n` : ''
            const after = targetIndex < lines.length - 1 ? `\n${lines.slice(targetIndex + 1).join('\n')}` : ''
            return (
              <pre
                data-testid="large-text-preview"
                className={`pb-[200px] p-3 text-sm leading-[20px] bg-muted text-foreground rounded font-mono ${wrapClass}`}
              >
                {before}
                <span
                  ref={highlightedLineRef}
                  className="bg-warning/30 transition-colors duration-300"
                >
                  {lines[targetIndex] || ' '}
                </span>
                {after}
              </pre>
            )
          }
          return (
            <pre
              data-testid="large-text-preview"
              className={`pb-[200px] p-3 text-sm leading-[20px] bg-muted text-foreground rounded font-mono ${wrapClass}`}
            >
              {displayContent}
            </pre>
          )
        }
        return (
          <div className={`pb-[200px] text-sm bg-muted text-foreground rounded font-mono ${
            lineWrap ? 'overflow-x-hidden' : 'overflow-x-auto'
          }`}>
            {lines.map((line, index) => {
              const lineNum = index + 1
              const isHighlighted = highlightedLine === lineNum
              return (
                <div 
                  key={index}
                  className={`flex transition-colors duration-300 ${isHighlighted ? 'bg-warning/30' : ''}`}
                  style={{ minHeight: '20px', lineHeight: '20px' }}
                >
                  <span className="w-12 flex-shrink-0 text-right pr-3 text-muted-foreground select-none border-r border-border/50 text-xs">
                    {lineNum}
                  </span>
                  <pre className={`flex-1 pl-3 ${
                    lineWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                  }`}>
                    {line || ' '}
                  </pre>
                </div>
              )
            })}
          </div>
        )
      } catch {
        return (
          <div className="text-center text-muted-foreground py-8">
            Cannot preview this file - content may be corrupted
          </div>
        )
      }
    }

    return (
      <div className="text-center text-muted-foreground py-8">
        Binary file - download to view content
      </div>
    )
  }

  const handleVirtualizedSaveClick = async () => {
    if (virtualizedRef.current) {
      setIsSaving(true)
      try {
        await virtualizedRef.current.save()
      } finally {
        setIsSaving(false)
      }
    }
  }

  const showSaveButton = viewMode === 'edit'
  const showCancelButton = viewMode === 'edit'

  return (
    <div ref={rootRef} className={`${isDesktopFullscreen ? 'fixed inset-0 z-50' : 'h-full'} relative flex flex-col bg-background`}>
      {!hideHeader && !isDesktopFullscreen && (
        <>
          <div className={`relative z-10 flex items-start gap-2 px-3 py-2 border-b border-border flex-shrink-0 overflow-hidden ${isMobileModal ? 'pt-3' : ''}`}>
            <div className="flex-1 min-w-0 overflow-hidden">
              <h3 className="text-foreground text-sm font-medium break-all leading-tight">
                {file.name}
              </h3>
              <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1 flex-wrap">
                <span className="bg-muted px-1.5 py-0.5 rounded text-xs truncate max-w-[80px] flex-shrink-0">{file.mimeType || 'Unknown'}</span>
                {(file.size > 0 || file.content !== undefined) && (
                  <span className="truncate flex-shrink-0">{formatFileSize(file.size)}</span>
                )}
                {new Date(file.lastModified).getTime() > 0 && (
                  <span className="hidden sm:inline truncate flex-shrink-0">{formatDate(file.lastModified)}</span>
                )}
                {shouldVirtualize && (
                  <span className="text-xs text-info flex-shrink-0">Virtualized</span>
                )}
                {hasVirtualizedChanges && (
                  <span className="text-xs text-warning flex-shrink-0">Unsaved changes</span>
                )}
              </div>
            </div>
            
            <div className="flex items-center gap-1 flex-shrink-0 mt-1">
              {hasRenderedPreview && viewMode !== 'edit' && (
                <Button 
                  variant={renderedPreview ? 'default' : 'outline'}
                  size="sm"
                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); setRenderedPreview(!renderedPreview) }}
                  className="h-7 w-7 p-0"
                  title={renderedPreview ? `Show raw ${previewLabel}` : `Preview rendered ${previewLabel}`}
                >
                  {renderedPreview ? <Code className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                </Button>
              )}

              {!readOnly && isHtmlFile && viewMode !== 'edit' && effectiveRawFileUrl && (
                <Button variant="outline" size="sm" asChild className="h-7 w-7 p-0">
                  <a href={effectiveRawFileUrl} target="_blank" rel="noopener noreferrer" title="Open HTML in new tab" onClick={(e) => e.stopPropagation()}>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </Button>
              )}
              
              {isTextFile && !renderedPreview && (
                <Button 
                  variant={lineWrap ? 'default' : 'outline'}
                  size="sm"
                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); setLineWrap(!lineWrap) }}
                  className="h-7 w-7 p-0"
                  title={lineWrap ? "Disable line wrap" : "Enable line wrap"}
                >
                  <WrapText className="w-3 h-3" />
                </Button>
              )}
              
              {!readOnly && isTextFile && viewMode !== 'edit' && (
                <Button variant="outline" size="sm" aria-label="Edit file" onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleEdit() }} className="h-7 w-7 p-0">
                  <Edit3 className="w-3 h-3" />
                </Button>
              )}
              
              {showSaveButton && (
                <Button variant="ghost" size="sm" aria-label="Save file" onClick={(e) => { e.stopPropagation(); e.preventDefault(); if (shouldVirtualize) { handleVirtualizedSaveClick(); } else { handleSave(); } }} disabled={isSaving || (shouldVirtualize && !hasVirtualizedChanges)} className={SUCCESS_TINT_BUTTON_CLASS}>
                  <Save className="w-3 h-3" />
                </Button>
              )}
              
              {showCancelButton && (
                <Button variant="ghost" size="sm" aria-label="Cancel editing" onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleCancel() }} className={DESTRUCTIVE_TINT_BUTTON_CLASS}>
                  <XIcon className="w-3 h-3" />
                </Button>
              )}
              
              {viewMode !== 'edit' && (
                <Button variant="outline" size="sm" aria-label="Download file" onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleDownload() }} className="h-7 w-7 p-0">
                  <Download className="w-3 h-3" />
                </Button>
              )}
              
              {!isMobilePreview && !isFullscreen && viewMode !== 'edit' && (
                <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); e.preventDefault(); setIsFullscreen(true) }} className="h-7 w-7 p-0" title="Enter fullscreen">
                  <Maximize2 className="w-3 h-3" />
                </Button>
              )}
              
              {viewMode !== 'edit' && isOverlayPreview && (
                <SpeechToggleButton
                  surfaceId={speechSurfaceId}
                  getContainer={() => rootRef.current}
                  mode="overlay"
                  className="h-7 w-7"
                  iconClassName="w-3.5 h-3.5"
                />
              )}
              {viewMode !== 'edit' && isMobileModal && onCloseModal && (
                <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); e.preventDefault(); onCloseModal() }} className={DESTRUCTIVE_TINT_BUTTON_CLASS} title="Close preview">
                  <X className="w-3 h-3" />
                </Button>
              )}
            </div>
          </div>
        </>
      )}

      {isFullscreen && (isDesktopFullscreen || hideHeader) && (
        <div className="absolute top-2 right-2 z-[60] flex items-center gap-1">
          <SpeechToggleButton
            surfaceId={speechSurfaceId}
            getContainer={() => rootRef.current}
            mode="overlay"
            className="h-6 w-6 rounded-full bg-background/80 shadow-sm backdrop-blur-sm"
            iconClassName="w-3.5 h-3.5"
          />
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => { e.stopPropagation(); e.preventDefault(); if (isMobilePreview) { onCloseModal?.() } else { setIsFullscreen(false) } }}
            className="h-6 w-6 p-0 rounded-full bg-background/80 text-muted-foreground shadow-sm backdrop-blur-sm hover:bg-muted hover:text-foreground"
            title={isMobilePreview ? 'Close preview' : 'Exit fullscreen'}
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}
      
      <div 
        ref={contentRef}
        className={`flex-1 ${viewMode === 'edit' && !shouldVirtualize ? 'overflow-hidden' : shouldVirtualize || showHtmlPreview ? '' : 'overflow-y-auto overscroll-contain'} min-h-0 overflow-x-hidden`}
      >
        <div className={`${shouldVirtualize || showHtmlPreview ? 'h-full' : 'p-2'} min-w-0`}>
          {renderContent()}
        </div>
      </div>
    </div>
  )
})
