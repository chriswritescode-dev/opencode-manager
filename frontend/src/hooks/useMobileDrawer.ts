import { useCallback, useMemo } from 'react'
import { useUrlParams } from './useUrlParams'

export type MobileOverlayKey = 'drawer' | 'catchup'

interface UseMobileDrawerReturn {
  overlay: MobileOverlayKey | null
  isDrawerOpen: boolean
  openDrawer: () => void
  openCatchUp: () => void
  close: () => void
}

export function useMobileDrawer(): UseMobileDrawerReturn {
  const { searchParams, updateParams, closePushedParams } = useUrlParams()

  const overlay = useMemo<MobileOverlayKey | null>(() => {
    const value = searchParams.get('mobileTab')
    return value === 'drawer' || value === 'catchup' ? value : null
  }, [searchParams])

  const openDrawer = useCallback(() => {
    updateParams((params) => params.set('mobileTab', 'drawer'), 'push')
  }, [updateParams])

  const openCatchUp = useCallback(() => {
    updateParams((params) => params.set('mobileTab', 'catchup'), 'push')
  }, [updateParams])

  const close = useCallback(() => {
    closePushedParams((params) => params.delete('mobileTab'))
  }, [closePushedParams])

  return { overlay, isDrawerOpen: overlay === 'drawer', openDrawer, openCatchUp, close }
}
