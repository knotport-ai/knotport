import type { CollaborationResult } from '../../shared/conversations/collaboration-wire'
import { collaborationFailure } from '../people/collaboration-cloud-client'
import type { CollaborationTransfers } from '../people/collaboration-file-transfers'

/** Fetches a revision into the private cache and puts it on the clipboard; its path stays in main. */
export async function copyRevisionToClipboard(
  input: Record<string, unknown>,
  ctx: Parameters<CollaborationTransfers['preview']>[0],
  deps: {
    transfers: Pick<CollaborationTransfers, 'preview'>
    cacheRoot: string
    /** False once another account signed in, whose clipboard this file must not reach. */
    isCurrent: () => boolean
  }
): Promise<CollaborationResult<{ copied: 'image' | 'file' }>> {
  const cached = await deps.transfers.preview(ctx, {
    spaceId: String(input.spaceId),
    fileId: String(input.fileId),
    revisionId: String(input.revisionId)
  })
  if (!deps.isCurrent()) {
    return collaborationFailure('ACCOUNT_CHANGED', 409)
  }
  if (!cached.ok) {
    return cached
  }
  const { copyCachedFileToClipboard } =
    await import('../window/clipboard/clipboard-attachment-copy')
  const copied = await copyCachedFileToClipboard({
    cacheRoot: deps.cacheRoot,
    filePath: cached.value.filePath,
    as: input.as === 'image' ? 'image' : 'file'
  })
  return copied ? { ok: true, value: { copied } } : collaborationFailure('COPY_FAILED', 500)
}
