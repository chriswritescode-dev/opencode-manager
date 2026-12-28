import { useCallback } from 'react'
import { useUrlParams } from './useUrlParams'

export interface UseUsageDialogReturn {
  isOpen: boolean
  open: () => void
  close: () => void
}

export function useUsageDialog(): UseUsageDialogReturn {
  const { searchParams, updateParams, closePushedParams } = useUrlParams()

  const isOpen = searchParams.get('usage') === 'open'

  const open = useCallback(() => {
    updateParams((p) => {
      p.set('usage', 'open')
      p.delete('mobileTab')
    }, 'push')
  }, [updateParams])

  const close = useCallback(() => {
    closePushedParams((p) => {
      p.delete('usage')
    })
  }, [closePushedParams])

  return {
    isOpen,
    open,
    close,
  }
}
