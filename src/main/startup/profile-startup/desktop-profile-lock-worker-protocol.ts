import type { KnotportdLockRecord } from '../../knotportd/instance-lock/knotportd-instance-lock-record'

export type DesktopProfileLockWorkerRequest = {
  profilePath: string
  ownerDirectory: string
}

export type DesktopProfileLockWorkerResponse =
  | { type: 'acquired'; locks: { path: string; record: KnotportdLockRecord }[] }
  | { type: 'failed'; message: string }
  | { type: 'lost' }
  | { type: 'released' }
