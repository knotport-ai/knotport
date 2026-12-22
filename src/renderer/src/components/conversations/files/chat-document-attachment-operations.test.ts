import { afterEach, describe, expect, it, vi } from 'vitest'
import { findSharedChatDocument, stageChatDocument } from './chat-document-attachment-operations'

const document = stageChatDocument({
  selectionHandle: 'selection',
  name: 'roadmap.pdf',
  mediaType: 'application/pdf',
  sizeBytes: 12,
  sha256: 'a'.repeat(64)
})

function shelf(name: string, sha256: string): void {
  vi.stubGlobal('window', {
    api: {
      collaboration: {
        files: {
          list: vi.fn(async () => ({
            ok: true,
            value: {
              items: [{ fileId: 'file', name, latestRevision: { revisionId: 'revision', sha256 } }],
              nextCursor: null
            }
          }))
        }
      }
    }
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('attaching a file the chat already shares', () => {
  it('pins the version on the shelf when the name and bytes match', async () => {
    shelf('roadmap.pdf', 'a'.repeat(64))
    await expect(findSharedChatDocument('group', document)).resolves.toEqual({
      kind: 'document',
      fileId: 'file',
      revisionId: 'revision',
      name: 'roadmap.pdf'
    })
  })

  it.each([
    ['other bytes', 'roadmap.pdf', 'b'.repeat(64)],
    ['another name', 'plan.pdf', 'a'.repeat(64)]
  ])('shares a new file for %s', async (_case, name, sha256) => {
    shelf(name, sha256)
    await expect(findSharedChatDocument('group', document)).resolves.toBeUndefined()
  })

  it('shares a new file when the shelf cannot be read', async () => {
    vi.stubGlobal('window', {
      api: {
        collaboration: { files: { list: vi.fn().mockRejectedValue(new Error('offline')) } }
      }
    })
    await expect(findSharedChatDocument('group', document)).resolves.toBeUndefined()
  })
})
