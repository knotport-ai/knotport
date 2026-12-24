import { expect, it } from 'vitest'
import { chatDocumentAttachments } from './chat-document-attachments'

const document = {
  kind: 'document',
  fileId: '20000000-0000-4000-9000-000000000001',
  revisionId: '20000000-0000-4000-9000-000000000002',
  name: 'REPORT.md'
}

it('reads a file with or without its size, and keeps it when the size is unusable', () => {
  const sizes = [18_000, undefined, 0, -1, 1.5, '18 KB', null]
  const read = sizes.map(
    (sizeBytes) => chatDocumentAttachments({ attachments: [{ ...document, sizeBytes }] })[0]
  )
  expect(read.map((entry) => entry?.name)).toEqual(sizes.map(() => 'REPORT.md'))
  expect(read.map((entry) => entry?.sizeBytes)).toEqual([
    18_000,
    ...sizes.slice(1).map(() => undefined)
  ])
  expect(chatDocumentAttachments({ attachments: [document] })).toEqual([document])
})
