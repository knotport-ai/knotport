import { describe, expect, it } from 'vitest'
import { chatAttachmentPreviews } from './chat-attachment-preview'

const previews = (...attachments: unknown[]) => chatAttachmentPreviews({ attachments })

describe('chatAttachmentPreviews', () => {
  it('classifies inline, blob and document attachments and drops their payloads', () => {
    expect(
      previews(
        { id: 'a', kind: 'image', name: 'a.png', dataUrl: 'data:image/png;base64,aGk=' },
        { dataUrl: 'data:image/jpeg;base64,aGk=' },
        { mime_type: 'image/heic', file_name: 'IMG_1.HEIC' },
        { name: 'scan.webp' },
        { kind: 'video', name: 'clip.mov' },
        { kind: 'voice', dataUrl: 'data:audio/webm;codecs=opus;base64,aGk=', durationMs: 900 },
        { mimeType: 'audio/mp4' },
        { kind: 'document', fileId: 'f', revisionId: 'r', name: 'Quarterly-Report.pdf' }
      )
    ).toEqual([
      { kind: 'image' },
      { kind: 'image' },
      { kind: 'image' },
      { kind: 'image' },
      { kind: 'video' },
      { kind: 'voice' },
      { kind: 'voice' },
      { kind: 'file', name: 'Quarterly-Report.pdf' }
    ])
  })

  it('keeps only the base name of a file and treats placeholder names as unnamed', () => {
    expect(
      previews(
        { kind: 'document', name: '/Users/demo/uploads/notes.md' },
        { kind: 'document', name: 'C:\\temp\\plan.docx' },
        { kind: 'document', name: 'File' },
        { kind: 'document', name: '..' },
        { kind: 'document' }
      )
    ).toEqual([
      { kind: 'file', name: 'notes.md' },
      { kind: 'file', name: 'plan.docx' },
      { kind: 'file' },
      { kind: 'file' },
      { kind: 'file' }
    ])
  })

  it('labels a location by its label, then its address', () => {
    expect(
      previews(
        { kind: 'location', label: 'Cafe', address: '1 Main St' },
        { latitude: 1, longitude: 2, address: '1 Main St' },
        { kind: 'location' }
      )
    ).toEqual([
      { kind: 'location', name: 'Cafe' },
      { kind: 'location', name: '1 Main St' },
      { kind: 'location' }
    ])
  })

  it('reads its own output unchanged and ignores malformed metadata', () => {
    const compact = previews(
      { kind: 'image' },
      { kind: 'document', name: 'photo.png' },
      { kind: 'location', label: 'Cafe' },
      { kind: 'voice' }
    )
    expect(chatAttachmentPreviews({ attachments: compact })).toEqual(compact)
    expect(previews(null, 'photo', ['x'])).toEqual([])
    expect(chatAttachmentPreviews({ attachments: 'photo' })).toEqual([])
    expect(chatAttachmentPreviews(undefined)).toEqual([])
  })
})
