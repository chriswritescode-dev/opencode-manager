import { useEffect } from 'react'
import { onServiceWorkerUpdate, offServiceWorkerUpdate } from '@/lib/serviceWorker'
import { showToast } from '@/lib/toast'

const UPDATE_TOAST_ID = 'pwa-update'

interface PwaUpdatePromptProps {
  subscribeToUpdate?: typeof onServiceWorkerUpdate
  unsubscribeFromUpdate?: typeof offServiceWorkerUpdate
}

export function PwaUpdatePrompt({
  subscribeToUpdate = onServiceWorkerUpdate,
  unsubscribeFromUpdate = offServiceWorkerUpdate,
}: PwaUpdatePromptProps = {}) {
  useEffect(() => {
    subscribeToUpdate(() => {
      showToast.info('Update ready', {
        id: UPDATE_TOAST_ID,
        duration: Infinity,
        action: { label: 'Reload', onClick: () => window.location.reload() },
      })
    })
    return () => {
      unsubscribeFromUpdate()
      showToast.dismiss(UPDATE_TOAST_ID)
    }
  }, [subscribeToUpdate, unsubscribeFromUpdate])

  return null
}
