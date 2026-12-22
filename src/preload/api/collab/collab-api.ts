import type {
  CollabEntryRequest,
  CollabResolveRequest,
  CollabSnapshot,
  CollabSnapshotRequest,
  CollabWriteResult
} from '../../../shared/collab/collab-ipc'

/** What the Projects of a chat agreed on, and the owner's decisions about it. */
export type CollabApi = {
  snapshot: (args: CollabSnapshotRequest) => Promise<CollabSnapshot>
  ratify: (args: CollabEntryRequest) => Promise<CollabWriteResult>
  resolve: (args: CollabResolveRequest) => Promise<CollabWriteResult>
  withdraw: (args: CollabEntryRequest) => Promise<CollabWriteResult>
  downgrade: (args: CollabEntryRequest) => Promise<CollabWriteResult>
  onChanged: (callback: () => void) => () => void
}
