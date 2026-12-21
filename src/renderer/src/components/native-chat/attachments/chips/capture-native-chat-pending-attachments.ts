import {
  nativeChatPendingAttachmentSnapshot,
  pendingAttachmentListeners
} from './native-chat-pending-attachment-cache'
import { capturePendingAttachments } from './native-chat-pending-attachment-custody'
import { currentDraftScope } from '../../drafts/native-chat-launch-draft-source'

export function captureNativeChatPendingAttachments(scopeKey: string, ids: readonly string[]) {
  return capturePendingAttachments(ids, nativeChatPendingAttachmentSnapshot(scopeKey), () =>
    pendingAttachmentListeners.get(currentDraftScope(scopeKey))?.forEach((listener) => listener())
  )
}
