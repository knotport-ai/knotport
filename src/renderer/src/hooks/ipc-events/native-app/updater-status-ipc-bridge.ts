import { toast } from 'sonner'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '../../../store/index'

const AUTOMATIC_UPDATE_TOAST_ID = 'automatic-desktop-update'

/** An install the user did not watch start: an automatic one, or one a quit or restart waits for. */
function unattendedInstall(status: UpdateStatus): { version: string; reopens: boolean } | null {
  if (status.state !== 'downloaded' || !status.installing) {
    return null
  }
  if (status.exitInstall) {
    // A quit installs without reopening Knotport.
    return { version: status.version, reopens: status.exitInstall === 'restart' }
  }
  return status.automaticDownload ? { version: status.version, reopens: true } : null
}

function applyUpdaterStatus(status: UpdateStatus): void {
  const { updateStatus: previous, setUpdateStatus } = useAppStore.getState()
  setUpdateStatus(status)
  const installing = unattendedInstall(status)
  if (status.automaticDownload && status.state === 'downloading') {
    if (!previous.automaticDownload || previous.state !== 'downloading') {
      toast.info(
        translate('updates.automatic.downloading', 'Downloading Knotport {{version}}…', {
          version: status.version
        }),
        { id: AUTOMATIC_UPDATE_TOAST_ID }
      )
    }
  } else if (installing) {
    if (!unattendedInstall(previous)) {
      toast.loading(
        translate('updates.automatic.installing', 'Installing Knotport {{version}}…', {
          version: installing.version
        }),
        {
          id: AUTOMATIC_UPDATE_TOAST_ID,
          ...(installing.reopens
            ? {
                description: translate(
                  'updates.automatic.restarting',
                  'Knotport will restart automatically.'
                )
              }
            : {})
        }
      )
    }
  } else if (previous.automaticDownload || unattendedInstall(previous)) {
    toast.dismiss(AUTOMATIC_UPDATE_TOAST_ID)
  }
}

/** Installs updater listeners in their historical snapshot-before-push order. */
export function registerUpdaterStatusIpcBridge(unsubs: (() => void)[]): void {
  // Current behavior intentionally permits the initial snapshot to overwrite an earlier push.
  window.api.updater.getStatus().then(applyUpdaterStatus)

  unsubs.push(window.api.updater.onStatus(applyUpdaterStatus))
  unsubs.push(
    window.api.updater.onClearDismissal(() => {
      useAppStore.getState().clearDismissedUpdateVersion()
    })
  )
}
