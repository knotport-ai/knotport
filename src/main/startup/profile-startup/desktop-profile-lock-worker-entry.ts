import { parentPort, workerData } from 'node:worker_threads'
import { ensureOwnedPrivateDir } from '../../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { knotportdDataRootIsOnLocalDisk } from '../../knotportd/instance-lock/knotportd-data-root-locality'
import { acquireKnotportdInstanceLock } from '../../knotportd/instance-lock/knotportd-instance-lock'
import type { KnotportdInstanceLock } from '../../knotportd/instance-lock/knotportd-instance-lock-hold'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'
import type {
  DesktopProfileLockWorkerRequest,
  DesktopProfileLockWorkerResponse
} from './desktop-profile-lock-worker-protocol'

installWorkerSendLedger('knotport-desktop-profile-lock')

const port = parentPort
if (!port) {
  throw new Error('The desktop profile lock worker requires a parent.')
}
const { profilePath, ownerDirectory }: DesktopProfileLockWorkerRequest = workerData
const locks: KnotportdInstanceLock[] = []
const reply = (message: DesktopProfileLockWorkerResponse) => port.postMessage(message)
function close() {
  closeLocks()
  port?.close()
}
const onExclusivityLost = () => {
  reply({ type: 'lost' })
  // The parent must finish exiting before another desktop can take the profile lock.
}
try {
  const uid = process.getuid?.()
  if (process.platform !== 'darwin' || uid === undefined || uid !== process.geteuid?.()) {
    throw new Error('The Mac local runtime owner requires a macOS user.')
  }
  // Use the runtime role so older desktops also require holder proof.
  const lockOptions = { enforcePrivateDataRoot: false, reclaimHintRuntime: null, onExclusivityLost }
  locks.push(acquireKnotportdInstanceLock(profilePath, lockOptions))
  ensureOwnedPrivateDir(ownerDirectory, uid)
  if (!knotportdDataRootIsOnLocalDisk(ownerDirectory)) {
    throw new Error('The local runtime owner directory must be on this Mac.')
  }
  locks.push(acquireKnotportdInstanceLock(ownerDirectory, lockOptions))
  port.once('message', (request: unknown) => {
    if (request === 'release') {
      closeLocks()
      reply({ type: 'released' })
      port.close()
    } else {
      close()
    }
  })
  reply({ type: 'acquired', locks: locks.map(({ path, record }) => ({ path, record })) })
} catch (error) {
  reply({ type: 'failed', message: error instanceof Error ? error.message : String(error) })
  close()
}

function closeLocks() {
  for (const lock of locks.splice(0).toReversed()) {
    lock.release()
  }
}
