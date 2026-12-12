import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { NavItem } from '@/components/navigation/moreDrawerItems'
import { getPathWithReturnTo } from '@/lib/navigation'
import { openDialogParam } from './useDialogParam'
import { useUrlParams } from './useUrlParams'

export function useOpenNavItem(): (item: NavItem) => boolean {
  const location = useLocation()
  const navigate = useNavigate()
  const { updateParams } = useUrlParams()

  return useCallback((item: NavItem) => {
    if (item.to) {
      navigate(item.key === 'schedules'
        ? getPathWithReturnTo(item.to, `${location.pathname}${location.search}`)
        : item.to)
      return true
    }
    if (item.dialog) {
      openDialogParam(updateParams, item.dialog)
      return true
    }
    return false
  }, [location.pathname, location.search, navigate, updateParams])
}
