import { createPortal } from 'react-dom'
import { WORKBENCH_FLOATING_Z_BASE } from '@/lib/workbench/workbenchGeometry'
import { floatingStackIndex, frontmostFloatingId } from '@/lib/workbench/workbenchReducer'
import { FloatingWindow } from './FloatingWindow'
import { useWorkbench } from './workbench-context'

export function WorkbenchFloatingLayer() {
  const workbench = useWorkbench()
  if (!workbench) return null

  const { state, viewport } = workbench
  const frontmost = frontmostFloatingId(state)
  const floatingTabs = state.tabs.filter((tab) => tab.mode === 'floating')

  return createPortal(
    <div
      data-workbench-floating-layer=""
      className="pointer-events-none fixed inset-x-0 top-0 overflow-hidden"
      style={{ zIndex: WORKBENCH_FLOATING_Z_BASE, height: viewport.height }}
    >
      {floatingTabs.map((tab) => (
        <FloatingWindow
          key={tab.id}
          tab={tab}
          stackIndex={floatingStackIndex(state, tab.id)}
          focused={frontmost === tab.id}
        />
      ))}
    </div>,
    document.body,
  )
}
