import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Folder, FolderPlus, GitBranch, LayoutGrid, MoreHorizontal, Search } from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { AddRepoDialog } from '@/components/repo/AddRepoDialog'
import { OpenDirectoryDialog } from '@/components/servers/OpenDirectoryDialog'
import { BottomSheet, BottomSheetHeader } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { ProjectPickerContent } from '@/components/session/ProjectPickerContent'
import { remoteProjectName, type OpenCodeProject } from '@/api/opencode'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useRemoteProjectsByActivity } from '@/hooks/useRemoteProjects'
import { cn, getRepoDisplayName, shortenHomePath } from '@/lib/utils'
import type { Repo } from '@/api/types'
import { writeDefaultProject } from './newSessionDefault'
import type { DraftProject } from './draftProjects'

interface ProjectPickerSheetProps {
  isOpen: boolean
  onClose: () => void
  serverId: string
  selectedDirectory: string | null
  onSelect: (project: DraftProject) => void
}

function toRemoteDraftProject(project: OpenCodeProject, activityAt: number): DraftProject {
  return {
    key: project.id,
    name: remoteProjectName(project),
    directory: project.canonical,
    updatedAt: activityAt,
  }
}

interface RemoteProjectRowProps {
  project: OpenCodeProject
  isSelected: boolean
  onSelect: () => void
  onSetDefault: () => void
}

function RemoteProjectRow({ project, isSelected, onSelect, onSetDefault }: RemoteProjectRowProps) {
  const name = remoteProjectName(project)
  return (
    <div
      className={cn(
        'flex min-h-11 items-center rounded-md',
        isSelected ? 'bg-accent' : 'hover:bg-accent/60',
      )}
    >
      <button
        type="button"
        aria-pressed={isSelected}
        onClick={onSelect}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 text-left"
      >
        {project.vcs ? (
          <GitBranch aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-foreground">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{shortenHomePath(project.canonical)}</span>
        </span>
        {isSelected && <Check aria-hidden="true" className="size-4 shrink-0 text-foreground" />}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${name}`}
            className="flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onSetDefault}>Set as default</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export function ProjectPickerSheet({
  isOpen,
  onClose,
  serverId,
  selectedDirectory,
  onSelect,
}: ProjectPickerSheetProps) {
  const navigate = useNavigate()
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { repos } = useNavigableRepos(isLocal)
  const { projects, activityById } = useRemoteProjectsByActivity(serverId, { enabled: !isLocal })
  const [query, setQuery] = useState('')
  const [addRepoOpen, setAddRepoOpen] = useState(false)
  const [openDirectoryOpen, setOpenDirectoryOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [isOpen])

  const currentRepo = useMemo<Repo | undefined>(
    () => repos.find((repo) => repo.fullPath === selectedDirectory),
    [repos, selectedDirectory],
  )

  const filteredProjects = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return projects
    return projects.filter((project) => {
      const name = remoteProjectName(project).toLowerCase()
      return name.includes(needle) || project.canonical.toLowerCase().includes(needle)
    })
  }, [projects, query])

  const selectLocalRepo = (repo: Repo) => {
    onSelect({
      key: String(repo.id),
      name: getRepoDisplayName(repo),
      directory: repo.fullPath,
      updatedAt: repo.lastAccessedAt ?? repo.clonedAt,
    })
    onClose()
  }

  const selectRemoteProject = (project: OpenCodeProject) => {
    onSelect(toRemoteDraftProject(project, activityById.get(project.id) ?? project.time.updated))
    onClose()
  }

  const setRemoteDefault = (project: OpenCodeProject) => {
    writeDefaultProject(serverId, project.canonical)
  }

  const manageRepositories = () => {
    onClose()
    navigate('/repos')
  }

  const openCreateSource = () => {
    onClose()
    if (isLocal) {
      setAddRepoOpen(true)
      return
    }
    setOpenDirectoryOpen(true)
  }

  return (
    <>
      <BottomSheet
        isOpen={isOpen}
        onClose={onClose}
        heightClass="h-[80dvh]"
        ariaLabel="Choose a project"
      >
        <BottomSheetHeader title="Projects" />
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-3 pb-safe">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" className="min-h-11" onClick={openCreateSource}>
              <FolderPlus aria-hidden="true" className="size-4" />
              Choose Folder…
            </Button>
            {isLocal ? (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => {
                  onClose()
                  setAddRepoOpen(true)
                }}
              >
                + Add Repository
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" className="min-h-11" onClick={manageRepositories}>
              <LayoutGrid aria-hidden="true" className="size-4" />
              Manage repositories
            </Button>
          </div>

          {isLocal ? (
            <ProjectPickerContent
              open={isOpen}
              currentRepo={currentRepo}
              onSelectRepo={selectLocalRepo}
              onNavigate={(path) => {
                onClose()
                navigate(path)
              }}
              switchHint=""
              searchInputRef={searchInputRef}
              onSetDefault={(repo) => writeDefaultProject(serverId, repo.fullPath)}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  ref={searchInputRef}
                  aria-label="Search projects"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search projects..."
                  autoComplete="off"
                  className="pl-9 text-[16px] md:text-sm"
                />
              </div>
              <div
                role="listbox"
                aria-label="Projects"
                className="mt-2 min-h-0 flex-1 overflow-y-auto"
              >
                {filteredProjects.length === 0 ? (
                  <div className="p-4 text-sm text-muted-foreground">
                    {projects.length === 0 ? 'No projects on this server yet' : 'No projects found'}
                  </div>
                ) : (
                  filteredProjects.map((project) => (
                    <RemoteProjectRow
                      key={project.id}
                      project={project}
                      isSelected={project.canonical === selectedDirectory}
                      onSelect={() => selectRemoteProject(project)}
                      onSetDefault={() => setRemoteDefault(project)}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </BottomSheet>
      <AddRepoDialog open={addRepoOpen} onOpenChange={setAddRepoOpen} />
      {isLocal ? null : (
        <OpenDirectoryDialog serverId={serverId} open={openDirectoryOpen} onOpenChange={setOpenDirectoryOpen} />
      )}
    </>
  )
}
