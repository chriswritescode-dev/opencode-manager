import { memo, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { CalendarClock, Info, History } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useMobile } from '@/hooks/useMobile'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useScheduleUrlState, type ScheduleTab } from '@/hooks/useScheduleUrlState'
import { parseRepoRoute } from '@/lib/navigation'

interface TabDef {
  key: string
  label: string
  icon: React.ElementType
  onClick: () => void
  active: boolean
}

type TabBarMode = 'hidden' | 'schedule'

function getMobileTabRouteState(pathname: string): TabBarMode {
  const { repoId, section } = parseRepoRoute(pathname)
  return repoId !== null && section === 'schedules' ? 'schedule' : 'hidden'
}

function buildScheduleTabs(scheduleTab: ScheduleTab, setScheduleTab: (tab: ScheduleTab) => void): TabDef[] {
  return [
    {
      key: 'jobs',
      label: 'Jobs',
      icon: CalendarClock,
      onClick: () => setScheduleTab('jobs'),
      active: scheduleTab === 'jobs',
    },
    {
      key: 'detail',
      label: 'Detail',
      icon: Info,
      onClick: () => setScheduleTab('detail'),
      active: scheduleTab === 'detail',
    },
    {
      key: 'runs',
      label: 'Runs',
      icon: History,
      onClick: () => setScheduleTab('runs'),
      active: scheduleTab === 'runs',
    },
  ]
}

interface TabBarRowProps {
  tabs: TabDef[]
}

const TabBarRow = memo(function TabBarRow({ tabs }: TabBarRowProps) {
  return (
    <nav aria-label="Schedule navigation" className="fixed bottom-0 inset-x-0 z-40 flex border-t border-border bg-card/90 backdrop-blur-sm pb-safe">
      {tabs.map((tab) => {
        const Icon = tab.icon
        return (
          <button
            key={tab.key}
            type="button"
            aria-current={tab.active ? 'true' : undefined}
            className={cn(
              'relative flex-1 flex flex-col items-center justify-center gap-1 px-2 py-2 text-xs font-medium border-b-2 transition-colors',
              tab.active
                ? 'text-foreground border-primary'
                : 'text-muted-foreground border-transparent hover:text-foreground',
            )}
            onClick={tab.onClick}
          >
            <Icon className="w-5 h-5" />
            <span className="leading-none">{tab.label}</span>
          </button>
        )
      })}
    </nav>
  )
})

export const MobileTabBar = memo(function MobileTabBar() {
  const { pathname } = useLocation()
  const { scheduleTab, setScheduleTab } = useScheduleUrlState()
  const { overlay } = useMobileDrawer()
  const isMobile = useMobile()
  const mode = useMemo(() => getMobileTabRouteState(pathname), [pathname])

  const tabs = useMemo<TabDef[]>(
    () => buildScheduleTabs(scheduleTab, setScheduleTab),
    [scheduleTab, setScheduleTab],
  )

  if (!isMobile) return null
  if (mode === 'hidden') return null
  if (overlay !== null) return null

  return <TabBarRow tabs={tabs} />
})
