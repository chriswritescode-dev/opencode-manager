import { memo, type CSSProperties, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import type { AgentInfo } from '@opencode-manager/shared/opencode'
import { getAgentStyleVars } from '@/lib/agent-colors'
import { cn } from '@/lib/utils'
import { capitalize, handleMenuKeyDown, rowClassName } from './sessionMenuItems'

type SelectableAgent = Pick<AgentInfo, 'id' | 'name' | 'color' | 'description'>

type SessionMenuItemRole = 'menuitem' | 'menuitemradio' | 'menuitemcheckbox'

interface SessionMenuItemProps {
  role: SessionMenuItemRole
  checked?: boolean
  disabled?: boolean
  onSelect: () => void
  className?: string
  style?: CSSProperties
  title?: string
  ariaLabel?: string
  children: ReactNode
}

export function SessionMenuItem({
  role,
  checked,
  disabled,
  onSelect,
  className,
  style,
  title,
  ariaLabel,
  children,
}: SessionMenuItemProps) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitem' ? undefined : checked}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      aria-disabled={disabled ? 'true' : undefined}
      onClick={onSelect}
      style={style}
      className={cn('min-w-0', className)}
    >
      {children}
    </button>
  )
}

interface AgentPickerListProps {
  agents: SelectableAgent[]
  currentAgent: string
  onSelect: (agentId: string) => void
  mobile?: boolean
}

export const AgentPickerList = memo(function AgentPickerList({
  agents,
  currentAgent,
  onSelect,
  mobile = false,
}: AgentPickerListProps) {
  return (
    <div role="menu" aria-label="Agent" onKeyDown={handleMenuKeyDown}>
      {agents.map((agent) => {
        const checked = agent.id.toLowerCase() === currentAgent.toLowerCase()
        return (
          <SessionMenuItem
            key={agent.id}
            role="menuitemradio"
            checked={checked}
            title={agent.description || undefined}
            onSelect={() => onSelect(agent.id)}
            className={rowClassName(mobile)}
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: getAgentStyleVars(agent.id, agent.color)['--agent-color'] }}
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{capitalize(agent.name)}</span>
              {agent.description ? (
                <span className="truncate text-xs leading-snug text-muted-foreground">{agent.description}</span>
              ) : null}
            </span>
            {checked ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-highlight" /> : null}
          </SessionMenuItem>
        )
      })}
    </div>
  )
})
