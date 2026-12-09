import { useDesktop } from '@/hooks/useDesktop'
import { WorkbenchDock } from './WorkbenchDock'
import { WorkbenchFloatingLayer } from './WorkbenchFloatingLayer'
import { WorkbenchPaneHostProvider } from './WorkbenchPaneHost'
import { WorkbenchTaskbar } from './WorkbenchTaskbar'
import { useWorkbench } from './workbench-context'

export function DesktopWorkbench() {
  const isDesktop = useDesktop()
  const workbench = useWorkbench()

  if (!isDesktop || !workbench) return null

  return (
    <WorkbenchPaneHostProvider>
      <WorkbenchDock />
      <WorkbenchTaskbar />
      <WorkbenchFloatingLayer />
    </WorkbenchPaneHostProvider>
  )
}
