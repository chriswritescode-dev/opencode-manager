import { useEffect, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMobile } from '@/hooks/useMobile'
import { useSettings } from '@/hooks/useSettings'
import { useVersionCheck } from '@/hooks/useVersionCheck'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { MANAGER_COLOR_THEME_ID, OPENCODE_THEMES, isColorThemeId } from '@opencode-manager/shared/themes'
import { DEFAULT_TRANSCRIPT_VERBOSITY, UserPreferencesSchema, LOCAL_OPENCODE_SERVER_ID, type BackgroundSessionPopupFilters } from '@opencode-manager/shared/schemas'
import { readNewSessionDefault, writeNewSessionDefault, type NewSessionDefaultMode } from '@/components/session/newSessionDefault'
import { parsePopupFilterPatterns } from '@/lib/backgroundSessionPopupQueue'

const themePreferenceSchema = UserPreferencesSchema.pick({ theme: true })
const fontSizePreferenceSchema = UserPreferencesSchema.pick({ fontSize: true })
const transcriptVerbosityPreferenceSchema = UserPreferencesSchema.pick({ transcriptVerbosity: true })
import { ChevronRight, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { RadioOptionGroup } from '@/components/ui/radio-option-group'
import { SessionAutomationSettings } from './SessionAutomationSettings'
import { WalkthroughSettings } from './WalkthroughSettings'
import { ActivitySettings } from './ActivitySettings'
import { SettingsDisclosure } from './SettingsDisclosure'

export function GeneralSettings() {
  const { preferences, isLoading, updateSettings, isUpdating } = useSettings()
  const { data: versionInfo, isLoading: isVersionLoading } = useVersionCheck()
  const navigate = useNavigate()
  const [serverId] = useSidebarServerSelection()
  const [newSessionDefault, setNewSessionDefault] = useState<NewSessionDefaultMode>(readNewSessionDefault)
  const isLocalServer = serverId === LOCAL_OPENCODE_SERVER_ID
  const isMobile = useMobile()

  const handleNewSessionDefault = (mode: NewSessionDefaultMode) => {
    writeNewSessionDefault(mode)
    setNewSessionDefault(mode)
  }

  const openAllSchedules = () => {
    navigate('/schedules')
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground">General Preferences</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>OpenCode Manager</span>
          {isVersionLoading ? (
            <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
          ) : versionInfo?.currentVersion ? (
            <>
              <span className="text-sm font-mono bg-muted px-2 py-0.5 rounded">
                {versionInfo.currentVersion}
              </span>
              {versionInfo.updateAvailable && versionInfo.latestVersion && (
                <a
                  href={versionInfo.releaseUrl ?? ''}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-success hover:text-success/80 transition-colors"
                >
                  v{versionInfo.latestVersion} available
                </a>
              )}
            </>
          ) : (
            <span>unknown</span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="appearance">Appearance</Label>
          <p className="text-sm text-muted-foreground">
            Choose light, dark, or follow your system
          </p>
        </div>
        <Select
          value={preferences?.theme || 'dark'}
          onValueChange={(value) => {
            const parsedTheme = themePreferenceSchema.safeParse({ theme: value })
            if (parsedTheme.success) updateSettings({ theme: parsedTheme.data.theme })
          }}
        >
          <SelectTrigger id="appearance" className="w-full shrink-0 sm:w-40">
            <SelectValue placeholder="Select a theme" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="dark">Dark</SelectItem>
            <SelectItem value="light">Light</SelectItem>
            <SelectItem value="system">System</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="colorTheme">Theme</Label>
          <p className="text-sm text-muted-foreground">
            Use the Manager palette or an OpenCode theme
          </p>
        </div>
        <Select
          value={preferences?.colorTheme ?? MANAGER_COLOR_THEME_ID}
          onValueChange={(value) => {
            if (isColorThemeId(value)) updateSettings({ colorTheme: value })
          }}
        >
          <SelectTrigger id="colorTheme" className="w-full shrink-0 sm:w-40">
            <SelectValue placeholder="Select a theme" />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            <SelectItem value={MANAGER_COLOR_THEME_ID}>Manager</SelectItem>
            {OPENCODE_THEMES.map((theme) => (
              <SelectItem key={theme.id} value={theme.id}>
                {theme.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor="fontSize">Font size</Label>
          <p className="text-sm text-muted-foreground">
            Scale text and spacing across the app
          </p>
        </div>
        <Select
          value={preferences?.fontSize ?? 'medium'}
          onValueChange={(value) => {
            const parsedFontSize = fontSizePreferenceSchema.safeParse({ fontSize: value })
            if (parsedFontSize.success && parsedFontSize.data.fontSize) {
              updateSettings({ fontSize: parsedFontSize.data.fontSize })
            }
          }}
        >
          <SelectTrigger id="fontSize" className="w-full shrink-0 sm:w-40">
            <SelectValue placeholder="Select a font size" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="small">Small</SelectItem>
            <SelectItem value="medium">Default</SelectItem>
            <SelectItem value="large">Large</SelectItem>
            <SelectItem value="xlarge">Extra large</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isMobile && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0 space-y-0.5">
            <Label>Start new sessions in</Label>
            <p className="text-sm text-muted-foreground">
              Choose which project the phone home opens with
            </p>
          </div>
          <div className="shrink-0">
            <RadioOptionGroup
              name="new-session-default"
              value={newSessionDefault}
              onChange={handleNewSessionDefault}
              options={[
                { value: 'recent-project', label: 'Most recent project' },
                { value: 'default-directory', label: 'Default project' },
              ]}
            />
          </div>
        </div>
      )}

      <div className="divide-y divide-border">
        <div className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="simpleChatMode">Simple chat mode</Label>
            <p className="text-sm text-muted-foreground">
              Show only your messages and the assistant's replies. Hides tool calls, reasoning, diffs, and agent details.
            </p>
          </div>
          <Switch
            id="simpleChatMode"
            checked={preferences?.simpleChatMode ?? false}
            onCheckedChange={(checked) => updateSettings({ simpleChatMode: checked })}
          />
        </div>

        <div className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="autoScroll">Auto-scroll</Label>
            <p className="text-sm text-muted-foreground">
              Automatically scroll to bottom when new messages arrive
            </p>
          </div>
          <Switch
            id="autoScroll"
            checked={preferences?.autoScroll ?? true}
            onCheckedChange={(checked) => updateSettings({ autoScroll: checked })}
          />
        </div>

        <div className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="backgroundSessionPopups">Background session popups</Label>
            <p className="text-sm text-muted-foreground">
              Pop up a dialog when another session needs permission, asks a question, or finishes
            </p>
          </div>
          <Switch
            id="backgroundSessionPopups"
            checked={preferences?.backgroundSessionPopups ?? true}
            onCheckedChange={(checked) => updateSettings({ backgroundSessionPopups: checked })}
          />
        </div>

        {(preferences?.backgroundSessionPopups ?? true) && (
          <BackgroundPopupFiltersSection
            filters={preferences?.backgroundSessionPopupFilters}
            onChange={(filters) => updateSettings({ backgroundSessionPopupFilters: filters })}
          />
        )}

        {!preferences?.simpleChatMode && (
          <>
            <div className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="transcriptVerbosity">Transcript verbosity</Label>
                <p className="text-sm text-muted-foreground">
                  How much tool activity the chat shows. Low rolls tool calls into one summary line you can expand.
                </p>
              </div>
              <Select
                value={preferences?.transcriptVerbosity ?? DEFAULT_TRANSCRIPT_VERBOSITY}
                onValueChange={(value) => {
                  const parsedVerbosity = transcriptVerbosityPreferenceSchema.safeParse({ transcriptVerbosity: value })
                  if (parsedVerbosity.success && parsedVerbosity.data.transcriptVerbosity) {
                    updateSettings({ transcriptVerbosity: parsedVerbosity.data.transcriptVerbosity })
                  }
                }}
              >
                <SelectTrigger id="transcriptVerbosity" className="w-full shrink-0 sm:w-40">
                  <SelectValue placeholder="Select a verbosity level" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="showReasoning">Show reasoning</Label>
                <p className="text-sm text-muted-foreground">
                  Display model reasoning and thought process
                </p>
              </div>
              <Switch
                id="showReasoning"
                checked={preferences?.showReasoning ?? false}
                onCheckedChange={(checked) => updateSettings({ showReasoning: checked })}
              />
            </div>

            <div className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="groupToolCalls">Group tool calls</Label>
                <p className="text-sm text-muted-foreground">
                  Collapse tool activity into summary lines. Off shows every tool call on its own.
                </p>
              </div>
              <Switch
                id="groupToolCalls"
                checked={preferences?.groupToolCalls ?? true}
                onCheckedChange={(checked) => updateSettings({ groupToolCalls: checked })}
              />
            </div>

            <div className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="expandToolCalls">Expand tool calls</Label>
                <p className="text-sm text-muted-foreground">
                  Automatically expand tool call details by default
                </p>
              </div>
              <Switch
                id="expandToolCalls"
                checked={preferences?.expandToolCalls ?? false}
                onCheckedChange={(checked) => updateSettings({ expandToolCalls: checked })}
              />
            </div>

            <div className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <Label htmlFor="expandDiffs">Expand diffs</Label>
                <p className="text-sm text-muted-foreground">
                  Show file diffs expanded by default for edit operations
                </p>
              </div>
              <Switch
                id="expandDiffs"
                checked={preferences?.expandDiffs ?? true}
                onCheckedChange={(checked) => updateSettings({ expandDiffs: checked })}
              />
            </div>
          </>
        )}

        {isLocalServer && (
          <button
            type="button"
            onClick={openAllSchedules}
            className="flex w-full items-center justify-between gap-4 py-3 text-left"
          >
            <span className="min-w-0 space-y-0.5">
              <span className="block text-sm font-medium text-foreground">All schedules</span>
              <span className="block text-sm text-muted-foreground">
                Manage scheduled jobs across repositories
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        )}
      </div>

      {isUpdating && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Saving...</span>
        </div>
      )}

      <SessionAutomationSettings />

      <WalkthroughSettings />

      <ActivitySettings />
    </div>
  )
}

interface BackgroundPopupFiltersSectionProps {
  filters: BackgroundSessionPopupFilters | undefined
  onChange: (filters: BackgroundSessionPopupFilters) => void
}

function samePatterns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

function BackgroundPopupFiltersSection({ filters, onChange }: BackgroundPopupFiltersSectionProps) {
  const titlePrefixes = filters?.titlePrefixes ?? []
  const agents = filters?.agents ?? []
  const metadataKeys = filters?.metadataKeys ?? []
  const ruleCount = titlePrefixes.length + agents.length + metadataKeys.length
  const titleKey = titlePrefixes.join(', ')
  const agentKey = agents.join(', ')
  const metadataKey = metadataKeys.join(', ')
  const [titleDraft, setTitleDraft] = useState(titleKey)
  const [agentDraft, setAgentDraft] = useState(agentKey)
  const [metadataDraft, setMetadataDraft] = useState(metadataKey)

  useEffect(() => {
    setTitleDraft(titleKey)
  }, [titleKey])

  useEffect(() => {
    setAgentDraft(agentKey)
  }, [agentKey])

  useEffect(() => {
    setMetadataDraft(metadataKey)
  }, [metadataKey])

  const commit = (
    field: 'titlePrefixes' | 'agents' | 'metadataKeys',
    draft: string,
    saved: readonly string[],
    setDraft: (value: string) => void,
  ) => {
    const parsed = parsePopupFilterPatterns(draft)
    setDraft(parsed.join(', '))
    if (samePatterns(parsed, saved)) return
    onChange({
      titlePrefixes: field === 'titlePrefixes' ? parsed : titlePrefixes,
      agents: field === 'agents' ? parsed : agents,
      metadataKeys: field === 'metadataKeys' ? parsed : metadataKeys,
    })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>, commitField: () => void) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    commitField()
  }

  return (
    <SettingsDisclosure
      title="Ignored finished sessions"
      contentClassName="pb-3"
      meta={
        ruleCount > 0 ? (
          <Badge variant="outline" className="text-xs">
            {ruleCount} {ruleCount === 1 ? 'rule' : 'rules'}
          </Badge>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Hidden agents, subagents, and automated sessions are always skipped. Add custom rules separated by commas (* matches any characters).
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="popupIgnoreTitlePrefixes">Title prefixes</Label>
            <Input
              id="popupIgnoreTitlePrefixes"
              value={titleDraft}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={() => commit('titlePrefixes', titleDraft, titlePrefixes, setTitleDraft)}
              onKeyDown={(event) =>
                handleKeyDown(event, () =>
                  commit('titlePrefixes', titleDraft, titlePrefixes, setTitleDraft),
                )
              }
              placeholder="Loop:, audit:, Scheduled:"
              className="text-[16px] sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="popupIgnoreAgents">Agents</Label>
            <Input
              id="popupIgnoreAgents"
              value={agentDraft}
              onChange={(event) => setAgentDraft(event.target.value)}
              onBlur={() => commit('agents', agentDraft, agents, setAgentDraft)}
              onKeyDown={(event) =>
                handleKeyDown(event, () => commit('agents', agentDraft, agents, setAgentDraft))
              }
              placeholder="pmd-*, *-loop"
              className="text-[16px] sm:text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="popupIgnoreMetadataKeys">Metadata keys</Label>
            <Input
              id="popupIgnoreMetadataKeys"
              value={metadataDraft}
              onChange={(event) => setMetadataDraft(event.target.value)}
              onBlur={() => commit('metadataKeys', metadataDraft, metadataKeys, setMetadataDraft)}
              onKeyDown={(event) =>
                handleKeyDown(event, () =>
                  commit('metadataKeys', metadataDraft, metadataKeys, setMetadataDraft),
                )
              }
              placeholder="projectmd.*, myplugin.*"
              className="text-[16px] sm:text-sm"
            />
          </div>
        </div>
      </div>
    </SettingsDisclosure>
  )
}
