// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import {
  bindDocumentMonaco,
  type DocumentEditorBinding,
  type DocumentSelection
} from './document-monaco-binding'
import { createDocumentUndo, DOCUMENT_MARKDOWN, DOCUMENT_REMOTE_EDIT } from './document-yjs'

vi.mock('@/lib/editor/monaco/monaco-setup', async () => ({
  monaco: await import('monaco-editor/esm/vs/editor/editor.api.js')
}))

const cleanups: (() => void)[] = []

function setup(initial: string, canEdit = true) {
  const doc = new Y.Doc()
  const text = doc.getText(DOCUMENT_MARKDOWN)
  text.insert(0, initial)
  const undo = createDocumentUndo(doc)
  const host = document.createElement('div')
  document.body.append(host)
  const editor = monaco.editor.create(host, { value: '', language: 'plaintext' })
  const model = editor.getModel()
  if (!model) {
    throw new Error('no model')
  }
  const selections: (DocumentSelection | null)[] = []
  const binding: DocumentEditorBinding = bindDocumentMonaco({
    editor,
    text,
    undo,
    canEdit: () => canEdit,
    onSelection: (selection) => selections.push(selection),
    onLimit: vi.fn()
  })
  cleanups.push(() => {
    binding.dispose()
    editor.dispose()
    host.remove()
  })
  const edits: unknown[] = []
  doc.on('update', (_update: Uint8Array, origin: unknown) => edits.push(origin))
  return { doc, text, undo, editor, model, binding, selections, edits }
}

beforeEach(() => {
  // happy-dom has no canvas; Monaco only measures font widths with it.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Monaco reads only measureText from this stub.
    {
      measureText: (text: string) => ({ width: text.length * 7 })
    } as unknown as CanvasRenderingContext2D
  )
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
  vi.restoreAllMocks()
})

describe('bindDocumentMonaco', () => {
  it('shows other people’s edits without sending them back as local ones', () => {
    const { doc, text, model, edits } = setup('Hello world')
    doc.transact(() => {
      text.delete(0, 5)
      text.insert(0, 'Goodbye')
    }, DOCUMENT_REMOTE_EDIT)
    expect(model.getValue()).toBe('Goodbye world')
    expect(edits).toEqual([DOCUMENT_REMOTE_EDIT])
  })

  it('writes typing into the shared text, and one undo takes it back', () => {
    const { text, undo, editor, model } = setup('Hello')
    editor.setPosition({ lineNumber: 1, column: 6 })
    editor.trigger('keyboard', 'type', { text: ' team' })
    expect(text.toString()).toBe('Hello team')
    undo.undo()
    expect(text.toString()).toBe('Hello')
    expect(model.getValue()).toBe('Hello')
  })

  it('refuses input from someone who may only read', () => {
    const { text, model, edits } = setup('Read me', false)
    model.applyEdits([{ range: new monaco.Range(1, 1, 1, 1), text: 'Changed ' }])
    expect(model.getValue()).toBe('Read me')
    expect(text.toString()).toBe('Read me')
    expect(edits).toEqual([])
  })

  it('returns to a selection from its anchor after the text around it moved', () => {
    const { text, editor, binding, model, selections } = setup('First line\nSecond line')
    editor.setSelection(new monaco.Selection(2, 1, 2, 7))
    const selected = selections.at(-1)
    expect(selected?.text).toBe('Second')
    editor.setPosition({ lineNumber: 1, column: 1 })
    text.insert(0, 'Title\n\n')
    if (!selected) {
      throw new Error('nothing selected')
    }
    binding.reveal(selected.anchor)
    const revealed = editor.getSelection()
    expect(revealed && model.getValueInRange(revealed)).toBe('Second')
  })

  it('drops the shared text from memory once the doc is closed', async () => {
    vi.useFakeTimers()
    const { binding, editor, model } = setup('Private')
    binding.dispose()
    editor.setModel(null)
    await vi.runAllTimersAsync()
    vi.useRealTimers()
    expect(model.isDisposed()).toBe(true)
  })

  it('selects the active prose paragraph without mutating shared text and tracks anchor line shifts', () => {
    const { text, editor, binding, edits } = setup(
      '# Launch Spec\n\nFirst paragraph line.\n\nSecond paragraph.'
    )
    editor.setPosition({ lineNumber: 1, column: 1 })
    const picked = binding.selectCurrentParagraph()
    expect(picked?.text).toBe('First paragraph line.')
    expect(binding.getParagraphEndLine()).toBe(3)
    expect(edits).toEqual([])

    // Peer inserts two lines above the paragraph; anchorEndLine updates dynamically.
    if (!picked) {
      throw new Error('expected picked paragraph')
    }
    text.insert(0, 'Banner\n\n')
    expect(binding.anchorEndLine(picked.anchor)).toBe(5)
  })

  it('mounts and cleans up inline zone and selection widget DOM nodes on dispose', () => {
    const { editor, binding, selections } = setup('Alpha beta gamma')
    editor.setSelection(new monaco.Selection(1, 1, 1, 6))
    const selected = selections.at(-1)
    expect(selected?.text).toBe('Alpha')
    binding.setInlineZone({ afterLineNumber: 1, heightPx: 120 })
    binding.setSelectionWidget(selected?.anchor ?? null)
    expect(binding.inlineZoneNode?.isConnected).toBe(true)
    expect(binding.inlineZoneNode?.style.display).toBe('block')
    expect(binding.selectionWidgetNode?.style.display).toBe('block')

    binding.dispose()
    expect(binding.inlineZoneNode?.isConnected).toBe(false)
    expect(binding.selectionWidgetNode?.isConnected).toBe(false)
  })
})
