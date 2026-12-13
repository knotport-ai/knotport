// Plain-Node runtime entrypoint loaded by `knotport serve --supervise` update helpers after electron-vite replaces out/main.
export { evaluateKnotportdActivation } from './activation/knotportd-activation-gate'
export {
  resolveKnotportdActivationReadinessTimeout,
  withKnotportdActivationLock
} from './activation/knotportd-activation-lock'
export { withActivatedVersion } from './activation/knotportd-activation-record'
export { captureKnotportdActivationSnapshot } from './activation/knotportd-activation-snapshot-capture'
export {
  readKnotportdCandidateProcess,
  knotportdCandidateWasLastOwner,
  stopRecordedKnotportdCandidate
} from './activation/knotportd-foreground-candidate-process'
export { putTransactionIncumbentBack } from './activation/knotportd-transaction-incumbent'
export {
  readKnotportdActivationRecord,
  readKnotportdActivationRecordStrict,
  writeKnotportdActivationRecord
} from './activation/knotportd-activation-record-store'
export { recoverInterruptedKnotportdActivation } from './activation/knotportd-activation-recovery'
export { writeKnotportdActivationTransaction } from './activation/knotportd-activation-transaction-store'
export {
  createKnotportdActivationTransaction,
  withKnotportdActivationCandidateProcess,
  withKnotportdActivationCandidateReady,
  withKnotportdActivationIncumbentStopped,
  withKnotportdActivationSnapshot
} from './activation/knotportd-activation-transaction-transitions'
export {
  initKnotportdHeldFenceTokenFile,
  KNOTPORTD_HELD_FENCE_TOKENS_FILE_NAME
} from './activation/knotportd-held-fence-tokens'
export {
  knotportdSnapshotPath,
  recoverKnotportdIncumbent
} from './activation/knotportd-incumbent-recovery'
export { KNOTPORTD_SHUTDOWN_DEADLINE_MS } from '../knotportd/host-lifecycle/managed-stop/knotportd-stop-deadlines'
export { resolveKnotportdSlotIdentity } from './activation/knotportd-recovery-slot'
export { rollBackUnchangedKnotportdActivation } from './activation/knotportd-unchanged-state-rollback'
export { knotportdSnapshotsRoot } from './host-state/knotportd-snapshot-room'
export { execKnotportdStateMutationOr } from './host-state/knotportd-state-mutation-exec'
export {
  captureKnotportdStateSnapshotCommand,
  knotportdSnapshotDirName,
  parseKnotportdSnapshotCapture
} from './host-state/knotportd-state-snapshot'
export { knotportdSnapshotFailureReason } from './host-state/knotportd-state-snapshot-space'
export { createLocalKnotportdHostTransport } from './install/knotportd-local-host-transport'
export { readRemoteKnotportdBuildHash } from './install/knotportd-remote-build-hash'
export { gcOldKnotportdVersions } from './install/knotportd-remote-gc'
export { knotportdRemoteBaseDir } from './install/knotportd-remote-windows-node'
export { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
export {
  KNOTPORTD_INSTALL_MODEL,
  remoteInstallVersionDirRegex
} from './install/remote-install-model'
export { gcRemoteNodeRuntimeStore } from './install/remote-node-runtime-store-gc'
export {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from './install/remote-versioned-install'
export { getRemoteHostPlatform } from '../ssh/remote-host/ssh-remote-platform'
