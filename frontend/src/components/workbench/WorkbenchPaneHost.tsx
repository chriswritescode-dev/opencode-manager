import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { useWorkbench } from './workbench-context'
import { WorkbenchPaneBody } from './WorkbenchPaneBody'

type WorkbenchPaneHostRegistry = {
  hosts: Map<string, HTMLDivElement>
  parkingRef: RefObject<HTMLDivElement | null>
}

const WorkbenchPaneHostContext = createContext<WorkbenchPaneHostRegistry | null>(null)

export function WorkbenchPaneHostProvider({ children }: { children: ReactNode }) {
  const workbench = useWorkbench()
  const tabs = useMemo(() => workbench?.state.tabs ?? [], [workbench])
  const hostsRef = useRef(new Map<string, HTMLDivElement>())
  const parkingRef = useRef<HTMLDivElement>(null)
  const hosts = hostsRef.current

  for (const tab of tabs) {
    if (hosts.has(tab.id)) continue
    const host = document.createElement('div')
    host.className = 'flex h-full min-h-0 w-full flex-col'
    host.dataset.workbenchPaneHost = ''
    hosts.set(tab.id, host)
  }

  useLayoutEffect(() => {
    const liveIds = new Set(tabs.map((tab) => tab.id))
    for (const [id, host] of hosts) {
      if (liveIds.has(id)) continue
      host.remove()
      hosts.delete(id)
    }
  }, [tabs, hosts])

  const registry = useMemo<WorkbenchPaneHostRegistry>(() => ({ hosts, parkingRef }), [hosts])

  return (
    <WorkbenchPaneHostContext.Provider value={registry}>
      {children}
      <div hidden data-workbench-parking ref={parkingRef} />
      {tabs.map((tab) => {
        const host = hosts.get(tab.id)
        return host ? createPortal(<WorkbenchPaneBody tab={tab} />, host, tab.id) : null
      })}
    </WorkbenchPaneHostContext.Provider>
  )
}

export function WorkbenchPaneSlot({ tabId, className }: { tabId: string; className?: string }) {
  const registry = useContext(WorkbenchPaneHostContext)
  const slotRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const slot = slotRef.current
    const host = registry?.hosts.get(tabId)
    if (!slot || !host) return
    const parking = registry?.parkingRef.current
    slot.appendChild(host)
    return () => {
      if (registry?.hosts.get(tabId) !== host) {
        host.remove()
        return
      }
      if (parking) parking.appendChild(host)
      else host.remove()
    }
  }, [registry, tabId])

  return <div ref={slotRef} className={className} />
}
