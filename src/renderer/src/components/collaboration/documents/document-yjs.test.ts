import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  createDocumentUndo,
  documentAnchor,
  DOCUMENT_MARKDOWN,
  DOCUMENT_PASTE_CHUNK_BYTES,
  DOCUMENT_REMOTE_EDIT,
  replaceDocumentText,
  resolveDocumentAnchor,
  reviseDocumentText
} from './document-yjs'

function markdown(initial = ''): Y.Text {
  const text = new Y.Doc().getText(DOCUMENT_MARKDOWN)
  if (initial) {
    text.insert(0, initial)
  }
  return text
}

function docOf(text: Y.Text): Y.Doc {
  if (!text.doc) {
    throw new Error('detached text')
  }
  return text.doc
}

function exchange(left: Y.Text, right: Y.Text): void {
  const fromLeft = Y.encodeStateAsUpdate(docOf(left))
  const fromRight = Y.encodeStateAsUpdate(docOf(right))
  Y.applyUpdate(docOf(left), fromRight, DOCUMENT_REMOTE_EDIT)
  Y.applyUpdate(docOf(right), fromLeft, DOCUMENT_REMOTE_EDIT)
}

describe('shared doc text', () => {
  it('keeps an anchor on its text while people write before, inside and after it', () => {
    const text = markdown('Intro. Ship on Friday. Outro.')
    const anchor = documentAnchor(text, 7, 22)
    const anchored = (): string => {
      const offsets = resolveDocumentAnchor(text, anchor)
      return offsets ? text.toString().slice(...offsets) : ''
    }
    expect(anchored()).toBe('Ship on Friday.')
    text.insert(0, 'New title\n')
    expect(anchored()).toBe('Ship on Friday.')
    text.insert(text.toString().indexOf('Friday'), 'next ')
    expect(anchored()).toBe('Ship on next Friday.')
    text.insert(text.length, ' More.')
    expect(anchored()).toBe('Ship on next Friday.')
  })

  it('refuses an anchor that is damaged or belongs to another doc', () => {
    const text = markdown('One')
    expect(resolveDocumentAnchor(text, { start: 'AA', end: '***' })).toBeNull()
    const other = documentAnchor(markdown('Somewhere else'), 2, 6)
    expect(resolveDocumentAnchor(text, other)).toBeNull()
  })

  it('collapses an anchor whose text was deleted, so its old words no longer match', () => {
    const text = markdown('Keep. Remove me. Keep.')
    const anchor = documentAnchor(text, 6, 16)
    text.delete(6, 10)
    const offsets = resolveDocumentAnchor(text, anchor)
    expect(offsets && text.toString().slice(...offsets)).not.toContain('Remove me.')
  })

  it('converges whichever order two people’s edits arrive in', () => {
    const left = markdown('Shared line')
    const right = markdown()
    exchange(left, right)
    replaceDocumentText(left, 0, 6, 'Our')
    replaceDocumentText(right, 7, 4, 'paragraph')
    const third = markdown()
    const fromLeft = Y.encodeStateAsUpdate(docOf(left))
    Y.applyUpdate(docOf(third), Y.encodeStateAsUpdate(docOf(right)))
    Y.applyUpdate(docOf(third), fromLeft)
    exchange(left, right)
    expect(left.toString()).toBe(right.toString())
    expect(third.toString()).toBe(left.toString())
    expect(left.toString()).toContain('Our')
    expect(left.toString()).toContain('paragraph')
  })

  it('keeps a comment on the words a revision leaves alone', () => {
    const before = 'People keep working, and nothing is lost.'
    const text = markdown(`# Goal\n${before}\n`)
    const from = text.toString().indexOf('nothing')
    const anchor = documentAnchor(text, from, from + 'nothing is lost'.length)
    reviseDocumentText(text, 7, before, 'For launch, people keep writing, and nothing is lost.')
    expect(text.toString()).toBe('# Goal\nFor launch, people keep writing, and nothing is lost.\n')
    const place = resolveDocumentAnchor(text, anchor)
    expect(place && text.toString().slice(...place)).toBe('nothing is lost')
  })

  it.each([
    ['aa', 'aaa'],
    ['aaa', 'a'],
    ['same', 'same'],
    ['x😀', 'x😁'],
    ['😀y', '🐀y'],
    ['gone', '']
  ])('revises %j to %j', (before, after) => {
    const text = markdown(`<${before}>`)
    reviseDocumentText(text, 1, before, after)
    expect(text.toString()).toBe(`<${after}>`)
  })

  it('undoes only this person’s edits', () => {
    const text = markdown('Base')
    const undo = createDocumentUndo(docOf(text))
    replaceDocumentText(text, 4, 0, ' mine')
    docOf(text).transact(() => text.insert(0, 'Theirs '), DOCUMENT_REMOTE_EDIT)
    undo.undo()
    expect(text.toString()).toBe('Theirs Base')
  })

  it('splits a large paste into bounded updates without breaking an emoji', () => {
    const text = markdown()
    const sizes: number[] = []
    docOf(text).on('update', (update: Uint8Array) => sizes.push(update.byteLength))
    const pasted = `a${'🚀'.repeat(DOCUMENT_PASTE_CHUNK_BYTES / 4)}`
    replaceDocumentText(text, 0, 0, pasted)
    expect(text.toString()).toBe(pasted)
    expect(sizes.length).toBeGreaterThan(1)
    expect(Math.max(...sizes)).toBeLessThan(DOCUMENT_PASTE_CHUNK_BYTES + 1024)
  })
})
