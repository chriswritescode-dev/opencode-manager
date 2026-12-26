import { useState, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSettings } from '@/hooks/useSettings'
import { Loader2, Plus, Trash2, Save, User, Users, Key, Pencil } from 'lucide-react'
import { showToast } from '@/lib/toast'
import { GitCredentialDialog, type GitCredentialSaveOptions } from './GitCredentialDialog'
import { RestartServerDialog } from './RestartServerDialog'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { randomId } from '@/lib/utils'
import type { GitCredential, GitIdentity, GitIdentityProfile, UserPreferences } from '@/api/types/settings'
import { isValidGitIdentityEmail } from '@opencode-manager/shared'
import { updateRepoGitCredential } from '@/api/repos'
import { useOpenCodeServerActions } from '@/hooks/useOpenCodeServerActions'
import { REPOS_QUERY_KEY, reposQueryOptions } from '@/lib/repoQuery'

function ensureCredentialId(credential: GitCredential): GitCredential {
  return credential.id ? credential : { ...credential, id: randomId() }
}

export function GitSettings() {
  const { preferences, isLoading, updateSettingsAsync, isUpdating } = useSettings()
  const queryClient = useQueryClient()
  const [gitCredentials, setGitCredentials] = useState<GitCredential[]>([])
  const [gitIdentity, setGitIdentity] = useState<GitIdentity>({ name: '', email: '' })
  const [gitIdentities, setGitIdentities] = useState<GitIdentityProfile[]>([])
  const [defaultGitCredentialId, setDefaultGitCredentialId] = useState<string | undefined>()
  const [isSaving, setIsSaving] = useState(false)
  const [hasChanges, setHasChanges] = useState(false)
  const [isCredentialDialogOpen, setIsCredentialDialogOpen] = useState(false)
  const [editingCredentialIndex, setEditingCredentialIndex] = useState<number | null>(null)
  const identityDirtyRef = useRef(false)

  const { data: repos = [] } = useQuery(reposQueryOptions())

  const {
    restartServerMutation,
    confirmOpen,
    setConfirmOpen,
    activeSessionCount,
    requestRestart,
    confirmRestart,
  } = useOpenCodeServerActions()

  const saveGitSettings = async (
    updates: Partial<UserPreferences>,
    options: { successMessage: string; toastId?: string; afterSave?: () => Promise<void> }
  ) => {
    const result = await updateSettingsAsync(updates)
    await options.afterSave?.()
    showToast.success(options.successMessage, options.toastId ? { id: options.toastId } : undefined)
    if (result.restartRequired) {
      await requestRestart()
    }
  }


  useEffect(() => {
    if (preferences) {
      setGitCredentials(preferences.gitCredentials || [])
      setDefaultGitCredentialId(preferences.defaultGitCredentialId)
      if (!identityDirtyRef.current) {
        setGitIdentity(preferences.gitIdentity || { name: '', email: '' })
        setGitIdentities(preferences.gitIdentities || [])
        setHasChanges(false)
      }
    }
  }, [preferences])

  const identityListsEqual = (a: GitIdentityProfile[], b: GitIdentityProfile[]) =>
    a.length === b.length && a.every((entry, index) =>
      entry.id === b[index]?.id && entry.name === b[index]?.name && entry.email === b[index]?.email)

  const checkForIdentityChanges = (newIdentity: GitIdentity, newIdentities: GitIdentityProfile[]) => {
    const currentIdentity = preferences?.gitIdentity || { name: '', email: '' }
    const identityChanged = currentIdentity.name !== newIdentity.name || currentIdentity.email !== newIdentity.email
    const identitiesChanged = !identityListsEqual(preferences?.gitIdentities || [], newIdentities)
    identityDirtyRef.current = identityChanged || identitiesChanged
    setHasChanges(identityChanged || identitiesChanged)
  }

  const openAddCredentialDialog = () => {
    setEditingCredentialIndex(null)
    setIsCredentialDialogOpen(true)
  }

  const openEditCredentialDialog = (index: number) => {
    setEditingCredentialIndex(index)
    setIsCredentialDialogOpen(true)
  }

  const handleEditClick = (e: React.MouseEvent, index: number) => {
    e.preventDefault()
    e.stopPropagation()
    openEditCredentialDialog(index)
  }

  const handleDeleteClick = (e: React.MouseEvent, index: number) => {
    e.preventDefault()
    e.stopPropagation()
    removeCredential(index)
  }

  const syncRepoAssignments = async (credentialId: string, repoIds: number[]) => {
    const selectedRepoIds = new Set(repoIds)
    const affectedRepos = repos.filter((repo) => selectedRepoIds.has(repo.id) || repo.gitCredentialId === credentialId)

    await Promise.all(
      affectedRepos.map((repo) => updateRepoGitCredential(
        repo.id,
        selectedRepoIds.has(repo.id) ? credentialId : undefined
      ))
    )
    await queryClient.invalidateQueries({ queryKey: REPOS_QUERY_KEY })
  }

  const saveCredential = async (credential: GitCredential, options: GitCredentialSaveOptions) => {
    let newCredentials: GitCredential[]
    const nextCredential = ensureCredentialId(credential)
    const nextDefaultGitCredentialId = options.makeDefault ? nextCredential.id : defaultGitCredentialId === nextCredential.id ? undefined : defaultGitCredentialId

    if (editingCredentialIndex !== null) {
      newCredentials = [...gitCredentials]
      newCredentials[editingCredentialIndex] = nextCredential
    } else {
      newCredentials = [...gitCredentials, nextCredential]
    }

    setGitCredentials(newCredentials)
    setDefaultGitCredentialId(nextDefaultGitCredentialId)
    
    try {
      await saveGitSettings(
        { gitCredentials: newCredentials, defaultGitCredentialId: nextDefaultGitCredentialId },
        {
          successMessage: 'Credential saved',
          afterSave: () => syncRepoAssignments(nextCredential.id!, options.repoIds),
        }
      )
    } catch {
      showToast.error('Failed to save credential')
    }
  }

  const removeCredential = async (index: number) => {
    const removedCredentialId = gitCredentials[index]?.id
    const newCredentials = gitCredentials.filter((_, i) => i !== index)
    const nextDefaultGitCredentialId = newCredentials.some((credential) => credential.id === defaultGitCredentialId)
      ? defaultGitCredentialId
      : undefined
    setGitCredentials(newCredentials)
    setDefaultGitCredentialId(nextDefaultGitCredentialId)

    try {
      await saveGitSettings(
        { gitCredentials: newCredentials, defaultGitCredentialId: nextDefaultGitCredentialId },
        {
          successMessage: 'Credential deleted',
          afterSave: removedCredentialId ? () => syncRepoAssignments(removedCredentialId, []) : undefined,
        }
      )
    } catch {
      showToast.error('Failed to delete credential')
    }
  }

  const updateIdentity = (field: keyof GitIdentity, value: string) => {
    const newIdentity = { ...gitIdentity, [field]: value }
    setGitIdentity(newIdentity)
    checkForIdentityChanges(newIdentity, gitIdentities)
  }

  const updateSavedIdentity = (index: number, field: keyof GitIdentity, value: string) => {
    const newIdentities = gitIdentities.map((identity, i) => i === index ? { ...identity, [field]: value } : identity)
    setGitIdentities(newIdentities)
    checkForIdentityChanges(gitIdentity, newIdentities)
  }

  const addIdentity = () => {
    const newIdentities = [...gitIdentities, { id: randomId(), name: '', email: '' }]
    setGitIdentities(newIdentities)
    checkForIdentityChanges(gitIdentity, newIdentities)
  }

  const removeIdentity = (index: number) => {
    const newIdentities = gitIdentities.filter((_, i) => i !== index)
    setGitIdentities(newIdentities)
    checkForIdentityChanges(gitIdentity, newIdentities)
  }

  const saveAll = async () => {
    if (![gitIdentity, ...gitIdentities].every((identity) => isValidGitIdentityEmail(identity.email))) {
      return
    }
    setIsSaving(true)
    try {
      showToast.loading('Saving git configuration...', { id: 'git-config' })
      await saveGitSettings(
        { gitCredentials, defaultGitCredentialId, gitIdentity, gitIdentities },
        {
          successMessage: 'Git configuration saved',
          toastId: 'git-config',
        }
      )
      await queryClient.invalidateQueries({ queryKey: ['repoGitIdentity'] })
      identityDirtyRef.current = false
      setHasChanges(false)
    } catch {
      showToast.error('Failed to save git configuration', { id: 'git-config' })
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="flex items-center justify-between px-6 py-4 border-b border-border">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Git Configuration</h2>
          <p className="text-sm text-muted-foreground">
            Manage your git identity and credentials for repository operations
          </p>
        </div>
        {hasChanges && (
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={saveAll}
            disabled={isSaving || isUpdating}
          >
            {isSaving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            Save Changes
          </Button>
        )}
      </div>

        <div className="grid grid-cols-1 gap-4 p-4 sm:gap-6 sm:p-6 @min-[1000px]:grid-cols-3 @min-[1000px]:items-start">
          <div className="min-w-0 space-y-4">
            <div className="flex items-center gap-3">
              <User className="w-4 h-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">Default identity</span>
              <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
                {gitIdentity.name || gitIdentity.email ? `${gitIdentity.name || 'No name'} <${gitIdentity.email || 'No email'}>` : 'Not configured'}
              </span>
            </div>

            <div className="space-y-4 sm:ml-7">
              <p className="text-sm text-muted-foreground">
                Used for commits by Manager and agents in repositories that have no identity of their own. Applies without restarting.
              </p>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="git-name">Name</Label>
                  <Input
                    id="git-name"
                    placeholder="Your Name"
                    value={gitIdentity.name}
                    onChange={(e) => updateIdentity('name', e.target.value)}
                    disabled={isSaving}
                    className="bg-background border-border text-foreground placeholder:text-placeholder"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="git-email">Email</Label>
                  <Input
                    id="git-email"
                    type="email"
                    placeholder="you@example.com"
                    value={gitIdentity.email}
                    onChange={(e) => updateIdentity('email', e.target.value)}
                    disabled={isSaving}
                    aria-invalid={!isValidGitIdentityEmail(gitIdentity.email)}
                    aria-describedby={!isValidGitIdentityEmail(gitIdentity.email) ? 'git-email-error' : undefined}
                    className="bg-background border-border text-foreground placeholder:text-placeholder"
                  />
                  {!isValidGitIdentityEmail(gitIdentity.email) && (
                    <p id="git-email-error" className="text-xs text-destructive">Enter a valid email address</p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="min-w-0 space-y-4 @min-[1000px]:col-span-2">
            <div className="flex items-center gap-3">
              <Key className="w-4 h-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">Credentials</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {gitCredentials.length} configured
              </span>
            </div>

            <div className="space-y-4 sm:ml-7">
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  Credentials for cloning private repositories
                </p>
               <Button
                 type="button"
                 variant="outline"
                 size="sm"
                 onClick={openAddCredentialDialog}
                 disabled={isSaving}
               >
                 <Plus className="h-4 w-4 mr-2" />
                 Add
                </Button>
              </div>

              {gitCredentials.length === 0 ? (
               <div className="rounded-lg border border-dashed border-border p-4 text-center">
                 <p className="text-sm text-muted-foreground">
                   No credentials configured. Click "Add" to add credentials.
                 </p>
               </div>
             ) : (
                <div className="min-w-0 overflow-x-auto rounded-lg border border-border">
                 <table className="w-full text-sm">
                    <thead className="bg-muted/50">
                     <tr>
                       <th className="px-3 py-2 text-left font-medium text-muted-foreground">Name</th>
                       <th className="px-3 py-2 text-left font-medium text-muted-foreground hidden sm:table-cell">Host</th>
                       <th className="px-3 py-2 text-left font-medium text-muted-foreground hidden sm:table-cell">Type</th>
                       <th className="px-3 py-2 text-right font-medium text-muted-foreground">Actions</th>
                     </tr>
                   </thead>
                   <tbody className="divide-y divide-border">
                     {gitCredentials.map((cred, index) => (
                       <tr key={index} className="hover:bg-accent/30 transition-colors">
                         <td className="px-3 py-2">
                           <div>
                             <span className="font-medium">{cred.name || 'Unnamed'}</span>
                             <div className="text-xs text-muted-foreground sm:hidden">{cred.host}</div>
                           </div>
                         </td>
                         <td className="px-3 py-2 text-muted-foreground hidden sm:table-cell">
                           {cred.host}
                         </td>
                        <td className="px-3 py-2 text-muted-foreground hidden sm:table-cell">
                          <span className="text-xs px-1.5 py-0.5 rounded bg-muted">
                            {cred.type === 'ssh' ? 'SSH' : 'PAT'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0"
                                onClick={(e) => handleEditClick(e, index)}
                                disabled={isSaving}
                                title="Edit"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                                onClick={(e) => handleDeleteClick(e, index)}
                                disabled={isSaving}
                                title="Delete"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                       </tr>
                     ))}
                   </tbody>
                 </table>
               </div>
             )}
           </div>
         </div>
       </div>

        <div className="border-t border-border p-4 sm:p-6">
          <div className="flex items-center gap-3">
            <Users className="w-4 h-4 shrink-0 text-muted-foreground" />
            <span className="font-medium">Saved identities</span>
            <span className="ml-auto text-xs text-muted-foreground">
              {gitIdentities.length} saved
            </span>
          </div>

          <div className="space-y-4 sm:ml-7">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                Presets you can apply to a repository from the commit box's "Commit as" selector. This writes the repository's local git config, shared by its worktrees.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addIdentity}
                disabled={isSaving}
              >
                <Plus className="h-4 w-4 mr-2" />
                Add
              </Button>
            </div>

            {gitIdentities.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-4 text-center">
                <p className="text-sm text-muted-foreground">
                  No saved identities. Click "Add" to create one.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {gitIdentities.map((identity, index) => (
                  <div key={identity.id} className="space-y-3 rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">Identity {index + 1}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                        onClick={() => removeIdentity(index)}
                        disabled={isSaving}
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor={`git-identity-${index}-name`}>Name</Label>
                        <Input
                          id={`git-identity-${index}-name`}
                          placeholder="Your Name"
                          value={identity.name}
                          onChange={(e) => updateSavedIdentity(index, 'name', e.target.value)}
                          disabled={isSaving}
                          className="bg-background border-border text-foreground placeholder:text-placeholder"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor={`git-identity-${index}-email`}>Email</Label>
                        <Input
                          id={`git-identity-${index}-email`}
                          type="email"
                          placeholder="you@example.com"
                          value={identity.email}
                          onChange={(e) => updateSavedIdentity(index, 'email', e.target.value)}
                          disabled={isSaving}
                          aria-invalid={!isValidGitIdentityEmail(identity.email)}
                          aria-describedby={!isValidGitIdentityEmail(identity.email) ? `git-identity-${index}-email-error` : undefined}
                          className="bg-background border-border text-foreground placeholder:text-placeholder"
                        />
                        {!isValidGitIdentityEmail(identity.email) && (
                          <p id={`git-identity-${index}-email-error`} className="text-xs text-destructive">Enter a valid email address</p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <GitCredentialDialog
         open={isCredentialDialogOpen}
         onOpenChange={setIsCredentialDialogOpen}
          onSave={saveCredential}
          credential={editingCredentialIndex !== null ? gitCredentials[editingCredentialIndex] : undefined}
          repos={repos}
          assignedRepoIds={editingCredentialIndex !== null && gitCredentials[editingCredentialIndex]?.id
            ? repos.filter((repo) => repo.gitCredentialId === gitCredentials[editingCredentialIndex]?.id).map((repo) => repo.id)
            : []}
          isDefault={editingCredentialIndex !== null && !!gitCredentials[editingCredentialIndex]?.id && defaultGitCredentialId === gitCredentials[editingCredentialIndex]?.id}
          isSaving={isSaving || isUpdating}
        />

        <RestartServerDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          activeSessionCount={activeSessionCount}
          isRestarting={restartServerMutation.isPending}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={confirmRestart}
        />
    </div>
  )
}
