import { memo, useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { useToolCallPermission } from '@/contexts/event-context'
import type { ActivityMember } from '@/lib/explorationGroups'
import { backgroundShellID, type ShellNoticeOutcome } from '@/lib/backgroundWork'
import type { WalkthroughSource } from '@opencode-manager/shared/schemas'
import { MessagePart } from './MessagePart'
import { StepFileChanges } from './StepFileChanges'
import { TRANSCRIPT_DETAIL_CLASS } from './transcriptStyles'

interface TranscriptGroupProps {
  members: ActivityMember[]
  label: string
  status: 'running' | 'completed' | 'failed'
  defaultExpanded: boolean
  shellOutcomes: ReadonlyMap<string, ShellNoticeOutcome>
  directory?: string
  repoFullPath?: string
  repoLocalPath?: string
  onFileClick?: (filePath: string, lineNumber?: number) => void
  onChildSessionClick?: (sessionId: string) => void
  onOpenWalkthrough?: (source?: WalkthroughSource) => void
}

type SharedProps = Omit<TranscriptGroupProps, 'members' | 'label' | 'status' | 'defaultExpanded'>

type ToolMember = Extract<ActivityMember, { type: 'tool' }>

function PermissionBlockedMember({ member, ...shared }: SharedProps & { member: ToolMember }) {
  const pendingPermission = useToolCallPermission(member.part.id, member.messageID)
  if (member.part.state.status !== 'running' || pendingPermission === null) return null
  return (
    <MessagePart
      part={member.part}
      messageID={member.messageID}
      directory={shared.directory}
      repoFullPath={shared.repoFullPath}
      repoLocalPath={shared.repoLocalPath}
      shellOutcome={shared.shellOutcomes.get(backgroundShellID(member.part) ?? '')}
      onFileClick={shared.onFileClick}
      onChildSessionClick={shared.onChildSessionClick}
      onOpenWalkthrough={shared.onOpenWalkthrough}
    />
  )
}

export const TranscriptGroup = memo(function TranscriptGroup({
  members,
  label,
  status,
  defaultExpanded,
  ...shared
}: TranscriptGroupProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [appliedDefault, setAppliedDefault] = useState(defaultExpanded)
  if (appliedDefault !== defaultExpanded) {
    setAppliedDefault(defaultExpanded)
    setExpanded(defaultExpanded)
  }

  return (
    <div className="my-1">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="group flex w-full min-w-0 items-center gap-2 py-0.5 text-left text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        {status === 'failed' ? (
          <span className="shrink-0 text-destructive">✗</span>
        ) : status === 'completed' ? (
          <span className="shrink-0">→</span>
        ) : (
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
        )}
        <span className="truncate">{label}</span>
        <ChevronRight className={`w-3.5 h-3.5 shrink-0 opacity-0 group-hover:opacity-100 transition-transform ${expanded ? 'rotate-90 opacity-100' : ''}`} />
      </button>
      {expanded ? (
        <div className={TRANSCRIPT_DETAIL_CLASS}>
          {members.map((member, index) => {
            if (member.type === 'files') {
              return (
                <StepFileChanges
                  key={`files-${member.messageID}-${index}`}
                  files={member.files}
                  snapshot={member.snapshot}
                  onFileClick={shared.onFileClick}
                />
              )
            }
            return (
              <MessagePart
                key={member.type === 'tool' ? member.part.id : `reasoning-${member.messageID}-${index}`}
                part={member.part}
                messageID={member.messageID}
                directory={shared.directory}
                repoFullPath={shared.repoFullPath}
                repoLocalPath={shared.repoLocalPath}
                shellOutcome={
                  member.type === 'tool'
                    ? shared.shellOutcomes.get(backgroundShellID(member.part) ?? '')
                    : undefined
                }
                onFileClick={shared.onFileClick}
                onChildSessionClick={shared.onChildSessionClick}
                onOpenWalkthrough={shared.onOpenWalkthrough}
              />
            )
          })}
        </div>
      ) : (
        members
          .filter((member): member is ToolMember => member.type === 'tool')
          .map((member) => (
            <PermissionBlockedMember key={member.part.id} member={member} {...shared} />
          ))
      )}
    </div>
  )
})
