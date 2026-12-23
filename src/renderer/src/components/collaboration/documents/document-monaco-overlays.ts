import { translate } from '@/i18n/i18n'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import type { editor } from 'monaco-editor'
import type * as Y from 'yjs'

export function registerDocumentUndoActions(
  view: editor.IStandaloneCodeEditor,
  undo: Y.UndoManager,
  canEdit: () => boolean
): () => void {
  const undoAction = view.addAction({
    id: 'shared-document.undo',
    label: translate('collaboration.documents.undo', 'Undo doc edit'),
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ],
    run: () => {
      if (canEdit()) {
        undo.undo()
      }
    }
  })
  const redoAction = view.addAction({
    id: 'shared-document.redo',
    label: translate('collaboration.documents.redo', 'Redo doc edit'),
    keybindings: [
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ,
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY
    ],
    run: () => {
      if (canEdit()) {
        undo.redo()
      }
    }
  })
  return () => {
    undoAction.dispose()
    redoAction.dispose()
  }
}

export function deltaEdits(
  model: editor.ITextModel,
  delta: Y.YTextEvent['delta']
): editor.IIdentifiedSingleEditOperation[] {
  const changes: editor.IIdentifiedSingleEditOperation[] = []
  let offset = 0
  let removed = 0
  let inserted = ''
  const flush = (): void => {
    if (removed === 0 && inserted === '') {
      return
    }
    const from = model.getPositionAt(offset)
    const to = model.getPositionAt(offset + removed)
    changes.push({ range: monaco.Range.fromPositions(from, to), text: inserted })
    offset += removed
    removed = 0
    inserted = ''
  }
  for (const operation of delta) {
    if (operation.retain !== undefined) {
      flush()
      offset += operation.retain
    } else if (operation.delete !== undefined) {
      removed += operation.delete
    } else if (typeof operation.insert === 'string') {
      inserted += operation.insert
    }
  }
  flush()
  return changes
}

export type InlineZoneSpec = {
  afterLineNumber: number
  heightPx: number
} | null

export type DocumentMonacoOverlays = {
  inlineZoneNode: HTMLDivElement | null
  selectionWidgetNode: HTMLDivElement | null
  setInlineZone: (spec: InlineZoneSpec) => void
  setSelectionWidget: (range: monaco.Range | null) => void
  findParagraphRange: () => monaco.Range | null
  getAnchorLine: () => number
  dispose: () => void
}

const ZONE_VERTICAL_PADDING_PX = 12
const MIN_ZONE_HEIGHT_PX = 64
const MIN_ZONE_WIDTH_PX = 120

/**
 * Manages Monaco's interactive inline zone (ViewZone spacer + clipped overlay host)
 * and contextual selection ContentWidget for shared-document Bot edits.
 */
export function createDocumentMonacoOverlays(
  view: editor.IStandaloneCodeEditor,
  model: editor.ITextModel
): DocumentMonacoOverlays {
  const domNode = view.getDomNode()
  // Mount inside `.overflow-guard` when available so scrolling clips the overlay cleanly inside the editor viewport.
  const clipHost = domNode?.querySelector<HTMLElement>('.overflow-guard') ?? domNode

  const inlineZoneNode = document.createElement('div')
  inlineZoneNode.dataset.documentInlineZone = ''
  inlineZoneNode.style.position = 'absolute'
  inlineZoneNode.style.zIndex = '18'
  inlineZoneNode.style.display = 'none'
  inlineZoneNode.style.pointerEvents = 'auto'
  clipHost?.appendChild(inlineZoneNode)

  let viewZoneId: string | null = null
  let currentZoneSpec: InlineZoneSpec = null
  let lastZoneTop = 0

  const syncZonePosition = (): void => {
    if (!currentZoneSpec) {
      inlineZoneNode.style.display = 'none'
      return
    }
    const layout = view.getLayoutInfo()
    const left = Math.max(layout.contentLeft - 6, 36)
    const rightGutter = Math.max(layout.verticalScrollbarWidth + 12, 20)
    const available = layout.width - left - rightGutter
    const width = Math.max(Math.min(MIN_ZONE_WIDTH_PX, Math.max(available, 0)), available)
    inlineZoneNode.style.left = `${left}px`
    inlineZoneNode.style.width = `${width}px`
    inlineZoneNode.style.top = `${lastZoneTop + 4}px`
    inlineZoneNode.style.display = 'block'
  }

  const setInlineZone = (spec: InlineZoneSpec): void => {
    currentZoneSpec = spec
    view.changeViewZones((accessor) => {
      if (viewZoneId) {
        accessor.removeZone(viewZoneId)
        viewZoneId = null
      }
      if (!spec) {
        inlineZoneNode.style.display = 'none'
        return
      }
      const spacer = document.createElement('div')
      const lineCount = Math.max(1, model.getLineCount())
      viewZoneId = accessor.addZone({
        afterLineNumber: Math.max(1, Math.min(spec.afterLineNumber, lineCount)),
        heightInPx: Math.max(
          MIN_ZONE_HEIGHT_PX,
          Math.ceil(spec.heightPx) + ZONE_VERTICAL_PADDING_PX
        ),
        domNode: spacer,
        onDomNodeTop: (top) => {
          lastZoneTop = top
          syncZonePosition()
        }
      })
    })
    syncZonePosition()
  }

  const selectionWidgetNode = document.createElement('div')
  selectionWidgetNode.dataset.documentSelectionWidget = ''
  selectionWidgetNode.style.zIndex = '25'
  selectionWidgetNode.style.pointerEvents = 'auto'
  selectionWidgetNode.style.display = 'none'

  let widgetPosition: monaco.editor.IContentWidgetPosition | null = null
  const selectionWidget: monaco.editor.IContentWidget = {
    getId: () => 'shared-document.selection-actions',
    getDomNode: () => selectionWidgetNode,
    getPosition: () => widgetPosition,
    allowEditorOverflow: true
  }
  view.addContentWidget(selectionWidget)

  const setSelectionWidget = (selectedRange: monaco.Range | null): void => {
    if (!selectedRange || selectedRange.isEmpty()) {
      widgetPosition = null
      selectionWidgetNode.style.display = 'none'
      view.layoutContentWidget(selectionWidget)
      return
    }
    selectionWidgetNode.style.display = 'block'
    const aboveLine =
      selectedRange.startLineNumber > 1
        ? model.getLineContent(selectedRange.startLineNumber - 1)
        : ''
    const clearShortHeading =
      aboveLine.trim().length > 0 && aboveLine.length < 28 ? aboveLine.length + 5 : 1
    const col = Math.min(
      model.getLineMaxColumn(selectedRange.startLineNumber),
      Math.max(selectedRange.startColumn, clearShortHeading)
    )
    widgetPosition = {
      position: { lineNumber: selectedRange.startLineNumber, column: col },
      preference: [
        monaco.editor.ContentWidgetPositionPreference.ABOVE,
        monaco.editor.ContentWidgetPositionPreference.BELOW
      ]
    }
    view.layoutContentWidget(selectionWidget)
  }

  const layoutSub = view.onDidLayoutChange(() => {
    syncZonePosition()
  })

  const scrollSub = view.onDidScrollChange(() => {
    if (currentZoneSpec) {
      syncZonePosition()
    }
  })

  const findParagraphRange = (): monaco.Range | null => {
    if (model.isDisposed()) {
      return null
    }
    const lineCount = model.getLineCount()
    let line = view.getPosition()?.lineNumber ?? 1
    const isProse = (num: number): boolean => {
      const content = model.getLineContent(num).trim()
      return content.length > 0 && !content.startsWith('#')
    }
    if (!isProse(line)) {
      let found = 0
      for (let i = line; i <= lineCount; i++) {
        if (isProse(i)) {
          found = i
          break
        }
      }
      if (!found) {
        for (let i = 1; i <= lineCount; i++) {
          if (model.getLineContent(i).trim().length > 0) {
            found = i
            break
          }
        }
      }
      if (!found) {
        return null
      }
      line = found
    }
    let start = line
    let end = line
    while (start > 1 && isProse(start - 1)) {
      start -= 1
    }
    while (end < lineCount && isProse(end + 1)) {
      end += 1
    }
    const maxCol = model.getLineMaxColumn(end)
    return maxCol > 1 ? new monaco.Range(start, 1, end, maxCol) : null
  }

  const getAnchorLine = (): number =>
    findParagraphRange()?.endLineNumber ?? view.getPosition()?.lineNumber ?? 1

  return {
    inlineZoneNode,
    selectionWidgetNode,
    setInlineZone,
    setSelectionWidget,
    findParagraphRange,
    getAnchorLine,
    dispose: () => {
      setInlineZone(null)
      view.removeContentWidget(selectionWidget)
      inlineZoneNode.remove()
      selectionWidgetNode.remove()
      layoutSub.dispose()
      scrollSub.dispose()
    }
  }
}
