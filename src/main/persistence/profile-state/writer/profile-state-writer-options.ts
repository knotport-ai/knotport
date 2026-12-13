import type { ProfileStateWriterStartupSnapshot } from './profile-state-writer-protocol'

export type ProfileStateWriterConnectionOptions = {
  workerPath?: string
  /** One diagnostic warning; delay alone never fails the request. */
  slowWarningMs?: number
  onFailure?: (error: Error) => void
  onSaveDelayChanged?: (delayed: boolean) => void
  reportInitializationFailure?: boolean
  onStartupSnapshot?: (snapshot: ProfileStateWriterStartupSnapshot) => void
  /** Monotonic clock; replace in tests to model stalled main loops. */
  clock?: () => number
}

export type ProfileStateWorkerAuthorityOptions = Pick<
  ProfileStateWriterConnectionOptions,
  'workerPath' | 'onFailure' | 'onSaveDelayChanged' | 'onStartupSnapshot'
> & {
  backupWorkerPath?: string
  /** Close the writer thread after this long without a command. */
  writerIdleStopMs?: number
}
