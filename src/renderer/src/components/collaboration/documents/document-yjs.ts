import * as Y from 'yjs'
import type { CollaborationDocumentAnchor } from '../../../../../shared/conversations/collaboration-document-wire'

export const DOCUMENT_MARKDOWN = 'markdown'
export const DOCUMENT_LOCAL_EDIT = Symbol('document edit')
export const DOCUMENT_REMOTE_EDIT = Symbol('document sync')
export const DOCUMENT_PASTE_CHUNK_BYTES = 24 * 1024

export function createDocumentUndo(doc: Y.Doc): Y.UndoManager {
  return new Y.UndoManager(doc.getText(DOCUMENT_MARKDOWN), {
    trackedOrigins: new Set([DOCUMENT_LOCAL_EDIT])
  })
}

export function encodeDocumentBytes(bytes: Uint8Array): string {
  let string = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    string += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(string).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function decodeDocumentBytes(binary: string): Uint8Array {
  return Uint8Array.from(atob(binary.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
    char.charCodeAt(0)
  )
}

export function documentAnchor(
  text: Y.Text,
  start: number,
  end: number
): CollaborationDocumentAnchor {
  return {
    start: encodeDocumentBytes(
      Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, start))
    ),
    end: encodeDocumentBytes(
      Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, end))
    )
  }
}

export function resolveDocumentAnchor(
  text: Y.Text,
  anchor: CollaborationDocumentAnchor
): [number, number] | null {
  const doc = text.doc
  if (!doc) {
    return null
  }
  try {
    // Only the person who undid a deletion can follow it, so nobody does: everyone sees one place.
    const start = Y.createAbsolutePositionFromRelativePosition(
      Y.decodeRelativePosition(decodeDocumentBytes(anchor.start)),
      doc,
      false
    )
    const end = Y.createAbsolutePositionFromRelativePosition(
      Y.decodeRelativePosition(decodeDocumentBytes(anchor.end)),
      doc,
      false
    )
    return start?.type === text && end?.type === text ? [start.index, end.index] : null
  } catch {
    return null
  }
}

export function replaceDocumentText(
  text: Y.Text,
  start: number,
  removed: number,
  insert: string
): void {
  const doc = text.doc
  if (!doc) {
    return
  }
  // Three UTF-8 bytes per UTF-16 unit bounds each paste frame, including emoji.
  const maxUnits = Math.floor(DOCUMENT_PASTE_CHUNK_BYTES / 3)
  let offset = 0
  do {
    let end = Math.min(offset + maxUnits, insert.length)
    if (end < insert.length && /[\uD800-\uDBFF]/.test(insert.charAt(end - 1))) {
      end--
    }
    doc.transact(() => {
      if (offset === 0 && removed > 0) {
        text.delete(start, removed)
      }
      if (end > offset) {
        text.insert(start + offset, insert.slice(offset, end))
      }
    }, DOCUMENT_LOCAL_EDIT)
    offset = end
  } while (offset < insert.length)
}

/** Replaces only the middle that differs, so comments on the words kept stay on them. */
export function reviseDocumentText(
  text: Y.Text,
  start: number,
  before: string,
  after: string
): void {
  const shortest = Math.min(before.length, after.length)
  let head = 0
  while (head < shortest && before[head] === after[head]) {
    head++
  }
  if (/[\uD800-\uDBFF]/.test(before.charAt(head - 1))) {
    head--
  }
  let tail = 0
  while (tail < shortest - head && before.at(-1 - tail) === after.at(-1 - tail)) {
    tail++
  }
  if (/[\uDC00-\uDFFF]/.test(before.charAt(before.length - tail))) {
    tail--
  }
  replaceDocumentText(
    text,
    start + head,
    before.length - head - tail,
    after.slice(head, after.length - tail)
  )
}
