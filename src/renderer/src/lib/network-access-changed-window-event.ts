import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { hostWindowEvent } from './host-window-event'

const accessChanged = hostWindowEvent('knotport:network-access-changed')
const accountChanged = hostWindowEvent('knotport:network-account-changed')

/** Knotport Network negotiations or grants of a host's account changed, or may have: what shows them re-reads. */
export const onNetworkAccessChanged = accessChanged.on
/** Another account of a host, or another sign-in of the same one: what showed the last one's starts over. */
export const onNetworkAccountChanged = accountChanged.on

export function emitNetworkAccessChangedWindowEvent(
  hostId: ExecutionHostId,
  isAccountChange = false
): void {
  if (isAccountChange) {
    accountChanged.emit(hostId)
  } else {
    accessChanged.emit(hostId)
  }
}
