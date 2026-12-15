import { useState, memo, useCallback } from 'react'
import { useMobile } from '@/hooks/useMobile'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DeleteDialog } from '@/components/ui/delete-dialog'
import { getFileApiUrl } from '@/api/files'
import { saveFileFromUrl } from '@/lib/download'
import { 
  File, 
  Folder, 
  FolderOpen, 
  ChevronRight, 
  ChevronDown,
  MoreVertical,
  Trash2,
  Edit3,
  Download
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { FileInfo } from '@/types/files'

interface FileTreeProps {
  files: FileInfo[]
  onFileSelect: (file: FileInfo) => void
  onLoadDirectory?: (path: string) => Promise<FileInfo | null>
  selectedFile: FileInfo | null
  onDelete: (path: string) => void
  onRename: (oldPath: string, newPath: string) => void
  currentPath?: string
  basePath?: string
  onNavigateUp?: () => void
  canNavigateUp?: boolean
}

interface TreeNodeProps {
  file: FileInfo
  level: number
  expanded: boolean
  onToggleExpand: () => void
  onFileSelect: (file: FileInfo) => void
  onLoadDirectory?: (path: string) => Promise<FileInfo | null>
  selectedFile?: FileInfo | null
  onDelete?: (path: string) => void
  onRename?: (oldPath: string, newPath: string) => void
}

function TreeNode({ file, level, expanded, onToggleExpand, onFileSelect, onLoadDirectory, selectedFile, onDelete, onRename }: TreeNodeProps) {
  const isMobile = useMobile()
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(file.name)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)

  const handleClick = useCallback(() => {
    if (file.isDirectory) {
      onToggleExpand()
      if (!expanded && !file.children && onLoadDirectory) {
        setLoading(true)
        onLoadDirectory(file.path)
          .finally(() => setLoading(false))
      }
    } else {
      onFileSelect(file)
    }
  }, [file, expanded, onLoadDirectory, onFileSelect, onToggleExpand])

  const handleDelete = () => {
    setDeleteDialogOpen(true)
  }

  const handleDeleteConfirm = () => {
    onDelete?.(file.path)
    setDeleteDialogOpen(false)
  }

  const handleDeleteCancel = () => {
    setDeleteDialogOpen(false)
  }

  const handleRename = () => {
    setEditing(true)
    setEditName(file.name)
  }

  const handleRenameSubmit = () => {
    if (editName && editName !== file.name) {
      const newPath = file.path.replace(/\/[^/]+$/, `/${editName}`)
      onRename?.(file.path, newPath)
    }
    setEditing(false)
  }

  const handleRenameCancel = () => {
    setEditing(false)
    setEditName(file.name)
  }

  const handleDownload = () => {
    if (file.isDirectory) return

    void saveFileFromUrl(getFileApiUrl(file.path, { params: { download: true } }), file.name)
  }

  const getFileIcon = () => {
    if (file.isDirectory) {
      return expanded ? <FolderOpen className="w-4 h-4" /> : <Folder className="w-4 h-4" />
    }
    
    const ext = file.name.split('.').pop()?.toLowerCase()
    const iconMap = new Map<string, string>([
      ['js', '🟨'],
      ['ts', '🔷'],
      ['jsx', '🟨'],
      ['tsx', '🔷'],
      ['json', '📋'],
      ['md', '📝'],
      ['html', '🌐'],
      ['css', '🎨'],
      ['png', '🖼️'],
      ['jpg', '🖼️'],
      ['jpeg', '🖼️'],
      ['gif', '🖼️'],
      ['svg', '🖼️'],
      ['pdf', '📄'],
      ['zip', '📦'],
    ])
    
    return (
      <span className="w-4 h-4 flex items-center justify-center text-xs">
        {iconMap.get(ext || '') || <File className="w-4 h-4" />}
      </span>
    )
  }

  return (
    <div>
      <div 
        className={`flex items-center gap-1 px-2 py-1 mb-1 hover:bg-muted rounded cursor-pointer group ${
          selectedFile?.path === file.path ? 'bg-muted' : ''
        }`}
        style={{ paddingLeft: `${level * 16 + 8}px` }}
      >
        {file.isDirectory && (
          <Button
            variant="ghost"
            size="sm"
            className="w-4 h-4 p-0"
            onClick={(e) => {
              e.stopPropagation()
              handleClick()
            }}
          >
            {loading ? (
              <ChevronRight className="w-3 h-3 animate-spin" />
            ) : expanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </Button>
        )}
        
        <div className="flex items-center gap-1 flex-1 min-w-0" onClick={handleClick}>
          {getFileIcon()}
          
          {editing ? (
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onBlur={handleRenameSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameSubmit()
                if (e.key === 'Escape') handleRenameCancel()
              }}
              onClick={(e) => e.stopPropagation()}
              className="h-10"
              autoFocus
            />
          ) : (
            <span className="text-sm truncate">{file.name}</span>
          )}
        </div>
        
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Actions for ${file.name}`}
              className={`w-6 h-6 p-0 ${isMobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
            >
              <MoreVertical className="w-3 h-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {!file.isDirectory && (
              <DropdownMenuItem onClick={handleDownload}>
                <Download className="w-4 h-4 mr-2" />
                Download
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={handleRename}>
              <Edit3 className="w-4 h-4 mr-2" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleDelete} className="text-destructive">
              <Trash2 className="w-4 h-4 mr-2" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      
      {file.isDirectory && expanded && (
        <div>
          {loading && !file.children ? (
            <div className="px-2 py-1 text-xs text-muted-foreground" style={{ paddingLeft: `${(level + 1) * 16 + 8}px` }}>
              Loading...
            </div>
          ) : (
            (file.children ?? []).map((child) => (
              <TreeNodeItem
                key={child.path}
                file={child}
                level={level + 1}
                onFileSelect={onFileSelect}
                onLoadDirectory={onLoadDirectory}
                selectedFile={selectedFile}
                onDelete={onDelete}
                onRename={onRename}
              />
            ))
          )}
        </div>
      )}

      <DeleteDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
        title={`Delete ${file.isDirectory ? 'Folder' : 'File'}`}
        description={`Are you sure you want to delete this ${file.isDirectory ? 'folder' : 'file'}?`}
        itemName={file.name}
      />
    </div>
  )
}

function TreeNodeItem({ file, level, onFileSelect, onLoadDirectory, selectedFile, onDelete, onRename }: Omit<TreeNodeProps, 'expanded' | 'onToggleExpand'>) {
  const [expanded, setExpanded] = useState(false)
  return (
    <TreeNode
      file={file}
      level={level}
      expanded={expanded}
      onToggleExpand={() => setExpanded((current) => !current)}
      onFileSelect={onFileSelect}
      onLoadDirectory={onLoadDirectory}
      selectedFile={selectedFile}
      onDelete={onDelete}
      onRename={onRename}
    />
  )
}

export const FileTree = memo(function FileTree({ files, onFileSelect, onLoadDirectory, selectedFile, onDelete, onRename, currentPath = '', basePath = '', onNavigateUp, canNavigateUp }: FileTreeProps) {
  const handleGoUp = () => {
    onNavigateUp?.()
  }

  const showGoUp = canNavigateUp ?? Boolean(currentPath && currentPath !== basePath)

  return (
    <div className="overflow-y-auto">
      {showGoUp && onNavigateUp && (
        <div 
          className="flex items-center gap-1 px-2 py-1 hover:bg-muted rounded cursor-pointer"
          onClick={handleGoUp}
        >
          <span className="w-4 h-4 flex items-center justify-center text-sm">↩️</span>
          <span className="text-sm text-muted-foreground">..</span>
        </div>
      )}
      
      {files.length === 0 ? (
        <div className="text-center text-muted-foreground py-8">
          No files in this directory
        </div>
      ) : (
        files.map((file) => (
          <TreeNodeItem
            key={file.path}
            file={file}
            level={0}
            onFileSelect={onFileSelect}
            onLoadDirectory={onLoadDirectory}
            selectedFile={selectedFile}
            onDelete={onDelete}
            onRename={onRename}
          />
        ))
      )}
    </div>
  )
})
