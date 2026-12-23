import { monaco } from '@/lib/editor/monaco/monaco-setup'
import type { editor } from 'monaco-editor'
import type * as Y from 'yjs'
import {
  DOCUMENT_SNAPSHOT_BYTES,
  type CollaborationDocumentAnchor,
  type CollaborationDocumentPresence
} from '../../../../../shared/conversations/collaboration-document-wire'
import {
  createDocumentMonacoOverlays,
  deltaEdits,
  registerDocumentUndoActions,
  type InlineZoneSpec
} from './document-monaco-overlays'
import { documentPeerColorClass } from './document-peer-color'
import { documentAnchor, replaceDocumentText, resolveDocumentAnchor } from './document-yjs'

export type DocumentSelection = {
  anchor: CollaborationDocumentAnchor
  text: string
  startLine?: number
  endLine?: number
}

export type DocumentEditorBinding = {
  dispose: () => void
  showPresence: (items: CollaborationDocumentPresence[]) => void
  /** Anchored comments stay findable from the text; the pending suggestion marks its own lines. */
  showMarks: (marks: DocumentMarks) => void
  reveal: (anchor: CollaborationDocumentAnchor) => void
  /** Selects the active paragraph in Monaco without touching shared text or sending the whole doc. */
  selectCurrentParagraph: () => DocumentSelection | null
  getParagraphEndLine: () => number | null
  setInlineZone: (spec: InlineZoneSpec) => void
  setSelectionWidget: (anchor: CollaborationDocumentAnchor | null) => void
  anchorEndLine: (anchor: CollaborationDocumentAnchor) => number | null
  inlineZoneNode: HTMLDivElement | null
  selectionWidgetNode: HTMLDivElement | null
}

export type DocumentMarks = {
  comments: readonly { anchor: CollaborationDocumentAnchor; authorAccountId: string | null }[]
  suggestion: CollaborationDocumentAnchor | null
}

const EMPTY_BINDING: DocumentEditorBinding = {
  dispose: () => {},
  showPresence: () => {},
  showMarks: () => {},
  reveal: () => {},
  selectCurrentParagraph: () => null,
  getParagraphEndLine: () => null,
  setInlineZone: () => {},
  setSelectionWidget: () => {},
  anchorEndLine: () => null,
  inlineZoneNode: null,
  selectionWidgetNode: null
}

export function bindDocumentMonaco(input: {
  editor: editor.IStandaloneCodeEditor
  text: Y.Text
  undo: Y.UndoManager
  canEdit: () => boolean
  onSelection: (selection: DocumentSelection | null) => void
  onLimit: () => void
}): DocumentEditorBinding {
  const { editor: view, text, undo, canEdit, onSelection, onLimit } = input
  const model = view.getModel()
  if (!model || !text.doc) {
    return EMPTY_BINDING
  }
  const doc = text.doc
  let applying = false
  let typing = false
  let disposed = false
  let caret: CollaborationDocumentAnchor | null = null
  let peers: CollaborationDocumentPresence[] = []
  let marks: DocumentMarks = { comments: [], suggestion: null }
  view.updateOptions({ quickSuggestions: false, wordBasedSuggestions: 'off' })
  const decorations = view.createDecorationsCollection()
  const markDecorations = view.createDecorationsCollection()
  const overlays = createDocumentMonacoOverlays(view, model)
  model.setEOL(monaco.editor.EndOfLineSequence.LF)
  model.setValue(text.toString())

  const range = (anchor: CollaborationDocumentAnchor): monaco.Range | null => {
    if (model.isDisposed()) {
      return null
    }
    const offsets = resolveDocumentAnchor(text, anchor)
    if (!offsets) {
      return null
    }
    const [start, end] = offsets.map((offset) => model.getPositionAt(offset))
    return monaco.Range.fromPositions(start, end)
  }

  const renderPresence = (): void => {
    decorations.set(
      peers.flatMap((peer) => {
        const selection = peer.cursor && range(peer.cursor)
        if (!selection) {
          return []
        }
        const peerColor = documentPeerColorClass(peer.accountId)
        return [
          {
            range: selection,
            options: {
              className: `document-peer-selection ${peerColor}`,
              afterContentClassName: `document-peer-caret ${peerColor}`,
              hoverMessage: peer.displayName
                ? { value: peer.displayName.replaceAll(/[\\`*_{}[\]()<>#+.!|]/g, '\\$&') }
                : undefined
            }
          }
        ]
      })
    )
  }

  const renderMarks = (): void => {
    const suggested = marks.suggestion && range(marks.suggestion)
    markDecorations.set([
      ...marks.comments.flatMap(({ anchor, authorAccountId }) => {
        const commented = range(anchor)
        return commented && !commented.isEmpty()
          ? [
              {
                range: commented,
                options: {
                  className: `document-comment-range ${documentPeerColorClass(authorAccountId ?? '')}`
                }
              }
            ]
          : []
      }),
      ...(suggested
        ? [
            {
              range: suggested,
              options: { isWholeLine: true, linesDecorationsClassName: 'document-suggestion-line' }
            },
            ...(suggested.isEmpty()
              ? []
              : [{ range: suggested, options: { className: 'document-suggestion-range' } }])
          ]
        : [])
    ])
  }

  const rememberCaret = (): void => {
    const selection = view.getSelection()
    if (selection && !typing && !applying && !model.isDisposed()) {
      caret = documentAnchor(
        text,
        model.getOffsetAt(selection.getStartPosition()),
        model.getOffsetAt(selection.getEndPosition())
      )
    }
  }
  const syncModel = (event: Y.YTextEvent): void => {
    if (typing || model.isDisposed()) {
      return
    }
    applying = true
    try {
      model.applyEdits(deltaEdits(model, event.delta))
      const selection = caret && range(caret)
      if (selection) {
        view.setSelection(selection)
      }
      caret = null
      renderPresence()
      renderMarks()
    } finally {
      applying = false
    }
  }
  doc.on('beforeTransaction', rememberCaret)
  text.observe(syncModel)

  const edit = model.onDidChangeContent((event) => {
    if (applying) {
      return
    }
    const tooLarge =
      model.getValueLength() > DOCUMENT_SNAPSHOT_BYTES ||
      event.changes.some((change) => change.text.includes('\0'))
    if (!canEdit() || tooLarge || event.isUndoing || event.isRedoing) {
      applying = true
      try {
        model.setValue(text.toString())
      } finally {
        applying = false
      }
      if (tooLarge) {
        onLimit()
      } else if (canEdit() && event.isUndoing) {
        undo.undo()
      } else if (canEdit() && event.isRedoing) {
        undo.redo()
      }
      return
    }
    typing = true
    try {
      for (const change of [...event.changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
        replaceDocumentText(
          text,
          change.rangeOffset,
          change.rangeLength,
          change.text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
        )
      }
    } finally {
      typing = false
    }
    renderPresence()
  })

  const toSelection = (selected: monaco.Selection): DocumentSelection => ({
    anchor: documentAnchor(
      text,
      model.getOffsetAt(selected.getStartPosition()),
      model.getOffsetAt(selected.getEndPosition())
    ),
    text: selected.isEmpty() ? '' : model.getValueInRange(selected),
    startLine: selected.startLineNumber,
    endLine: selected.endLineNumber
  })

  const selection = view.onDidChangeCursorSelection(({ selection: selected }) => {
    if (!applying) {
      onSelection(toSelection(selected))
    }
  })
  const disposeUndoActions = registerDocumentUndoActions(view, undo, canEdit)

  return {
    dispose: () => {
      if (disposed) {
        return
      }
      disposed = true
      overlays.dispose()
      edit.dispose()
      selection.dispose()
      disposeUndoActions()
      doc.off('beforeTransaction', rememberCaret)
      text.unobserve(syncModel)
      decorations.clear()
      markDecorations.clear()
      setTimeout(() => {
        if (!model.isDisposed() && !model.isAttachedToEditor()) {
          model.dispose()
        }
      }, 0)
    },
    showPresence: (items) => {
      peers = items
      renderPresence()
    },
    showMarks: (next) => {
      marks = next
      renderMarks()
    },
    reveal: (anchor) => {
      const selected = range(anchor)
      if (selected) {
        view.revealRangeInCenter(selected)
        view.setSelection(selected)
        view.focus()
      }
    },
    selectCurrentParagraph: () => {
      const para = overlays.findParagraphRange()
      if (!para) {
        return null
      }
      const next = new monaco.Selection(
        para.startLineNumber,
        para.startColumn,
        para.endLineNumber,
        para.endColumn
      )
      view.setSelection(next)
      view.revealRangeInCenterIfOutsideViewport(para)
      return toSelection(next)
    },
    getParagraphEndLine: () => overlays.findParagraphRange()?.endLineNumber ?? null,
    setInlineZone: overlays.setInlineZone,
    setSelectionWidget: (anchor) => overlays.setSelectionWidget(anchor ? range(anchor) : null),
    anchorEndLine: (anchor) => range(anchor)?.endLineNumber ?? null,
    inlineZoneNode: overlays.inlineZoneNode,
    selectionWidgetNode: overlays.selectionWidgetNode
  }
}
