import { ipcRenderer } from 'electron'
import {
  COLLABORATION_DOCUMENT_DRAFT_CHANNEL,
  COLLABORATION_DOCUMENT_SUGGEST_CANCEL_CHANNEL,
  COLLABORATION_DOCUMENT_SUGGEST_CHANNEL,
  type CollaborationDocumentSuggestionTarget,
  type CollaborationDocumentSuggestionInput,
  type CollaborationDocumentLocalApi,
  type CollaborationDocumentLocalOperation,
  type CollaborationDocumentLocalInput,
  type CollaborationDocumentLocalOutput
} from '../../../shared/conversations/collaboration-document-local-wire'
import {
  COLLABORATION_CHANGED_CHANNEL,
  COLLABORATION_REQUEST_CHANNEL,
  COLLABORATION_TRANSFER_PROGRESS_CHANNEL,
  type CollaborationChange,
  type CollaborationInput,
  type CollaborationOperation,
  type CollaborationOutput,
  type CollaborationResult,
  type CollaborationTransferProgress
} from '../../../shared/conversations/collaboration-wire'

function request<K extends CollaborationOperation>(operation: K) {
  return (
    input: CollaborationInput<K>,
    accountId?: string
  ): Promise<CollaborationResult<CollaborationOutput<K>>> =>
    ipcRenderer.invoke(COLLABORATION_REQUEST_CHANNEL, operation, input, accountId)
}

function onChanged(callback: (change: CollaborationChange) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, change: CollaborationChange): void =>
    callback(change)
  ipcRenderer.on(COLLABORATION_CHANGED_CHANNEL, listener)
  return () => ipcRenderer.removeListener(COLLABORATION_CHANGED_CHANNEL, listener)
}

function onProgress(callback: (progress: CollaborationTransferProgress) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, progress: CollaborationTransferProgress) =>
    callback(progress)
  ipcRenderer.on(COLLABORATION_TRANSFER_PROGRESS_CHANNEL, listener)
  return () => ipcRenderer.removeListener(COLLABORATION_TRANSFER_PROGRESS_CHANNEL, listener)
}

function draft<K extends CollaborationDocumentLocalOperation>(operation: K) {
  return (
    input: CollaborationDocumentLocalInput<K>
  ): Promise<CollaborationDocumentLocalOutput<K>> =>
    ipcRenderer.invoke(COLLABORATION_DOCUMENT_DRAFT_CHANNEL, operation, input)
}

export const collaborationApi = {
  capabilities: () => request('capabilities')({}),
  spaces: {
    list: request('spaces.list'),
    get: request('spaces.get'),
    create: request('spaces.create'),
    ensureDirect: request('spaces.ensureDirect'),
    ensureGroup: request('spaces.ensureGroup'),
    update: request('spaces.update'),
    members: request('spaces.members'),
    updateMember: request('spaces.updateMember')
  },
  invitations: {
    list: request('invitations.list'),
    incoming: request('invitations.incoming'),
    create: request('invitations.create'),
    preview: request('invitations.preview'),
    accept: request('invitations.accept'),
    revoke: request('invitations.revoke')
  },
  files: {
    list: request('files.list'),
    revisions: request('files.revisions'),
    start: request('files.start'),
    select: () => request('files.select')({}),
    stagePath: request('files.stagePath'),
    stageBytes: request('files.stageBytes'),
    upload: request('files.upload'),
    commit: request('files.commit'),
    download: request('files.download'),
    downloadDraft: request('files.downloadDraft'),
    open: request('files.open'),
    preview: request('files.preview'),
    copy: request('files.copy'),
    onProgress
  },
  documents: {
    list: request('documents.list'),
    get: request('documents.get'),
    create: request('documents.create'),
    update: request('documents.update'),
    pull: request('documents.pull'),
    push: request('documents.push'),
    comments: request('documents.comments'),
    addComment: request('documents.addComment'),
    revisions: request('documents.revisions'),
    getRevision: request('documents.getRevision'),
    createRevision: request('documents.createRevision'),
    restore: request('documents.restore'),
    listPresence: request('documents.listPresence'),
    publishPresence: request('documents.publishPresence'),
    suggest: (
      input: CollaborationDocumentSuggestionInput
    ): Promise<CollaborationResult<{ text: string }>> =>
      ipcRenderer.invoke(COLLABORATION_DOCUMENT_SUGGEST_CHANNEL, input),
    cancelSuggestion: (input: CollaborationDocumentSuggestionTarget): Promise<void> =>
      ipcRenderer.invoke(COLLABORATION_DOCUMENT_SUGGEST_CANCEL_CHANNEL, input),
    drafts: {
      listCached: draft('listCached'),
      load: draft('load'),
      enqueue: draft('enqueue'),
      prepare: draft('prepare'),
      checkpoint: draft('checkpoint'),
      removeCheckpoint: draft('removeCheckpoint'),
      discard: draft('discard')
    } satisfies CollaborationDocumentLocalApi,
    subscribe: (callback: (change: CollaborationChange) => void) =>
      onChanged((change) => {
        if (change.collections.includes('documents') || change.collections.includes('spaces')) {
          callback(change)
        }
      })
  },
  shares: {
    list: request('shares.list'),
    get: request('shares.get'),
    create: request('shares.create'),
    prepareWorkspace: request('shares.prepareWorkspace'),
    workspace: request('shares.workspace'),
    accept: request('shares.accept'),
    decline: request('shares.decline'),
    revoke: request('shares.revoke'),
    receipts: request('shares.receipts')
  },
  activity: { list: request('activity.list') },
  botOutputs: {
    list: request('botOutputs.list'),
    approve: request('botOutputs.approve'),
    decline: request('botOutputs.decline'),
    review: request('botOutputs.review')
  },
  onChanged
}

export type CollaborationApi = typeof collaborationApi
