// ProseMirror inline decoration plugin for highlighting `@mention` spans (including multi-word
// bot/person names like `@Remember anything`) inside `NativeChatPromptEditor` without mutating
// text nodes, caret coordinates, selection, IME composition, or Backspace behavior.
import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { COMPOSER_MENTION_HIGHLIGHT_CLASS } from '../../../people/composer/MentionHighlightTextarea'
import {
  splitMessageBodyWithMentions,
  type MentionLabelHint
} from '../../../people/message-mention-segments'

const inlineMentionHighlightKey = new PluginKey<readonly MentionLabelHint[]>(
  'nativeChatInlineMentionHighlight'
)

const COMPOSER_MENTION_CLASS = COMPOSER_MENTION_HIGHLIGHT_CLASS

function buildInlineMentionDecorations(
  doc: ProseMirrorNode,
  hints: readonly MentionLabelHint[]
): DecorationSet {
  if (hints.length === 0) {
    return DecorationSet.empty
  }
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock || !node.textContent.includes('@')) {
      return
    }
    // Map contiguous text runs inside this block so inline leaf pills do not skew offsets.
    let blockOffset = 0
    const runs: { textStart: number; textEnd: number; docFrom: number }[] = []
    let combined = ''
    node.forEach((child, childOffset) => {
      if (child.isText && child.text) {
        const textStart = blockOffset
        const textEnd = textStart + child.text.length
        runs.push({ textStart, textEnd, docFrom: pos + 1 + childOffset })
        combined += child.text
        blockOffset = textEnd
      } else {
        // Non-text inline leaf acts as a word boundary placeholder.
        combined += '\uFFFC'
        blockOffset += 1
      }
    })
    if (!combined.includes('@') || runs.length === 0) {
      return false
    }
    const segments = splitMessageBodyWithMentions(combined, undefined, hints)
    let cursor = 0
    for (const segment of segments) {
      const segStart = cursor
      const segEnd = cursor + segment.text.length
      cursor = segEnd
      if (segment.kind !== 'mention') {
        continue
      }
      for (const run of runs) {
        const overlapStart = Math.max(segStart, run.textStart)
        const overlapEnd = Math.min(segEnd, run.textEnd)
        if (overlapStart < overlapEnd) {
          const from = run.docFrom + (overlapStart - run.textStart)
          const to = run.docFrom + (overlapEnd - run.textStart)
          decorations.push(
            Decoration.inline(from, to, {
              class: COMPOSER_MENTION_CLASS,
              'data-composer-mention-highlight': segment.mentionKind
            })
          )
        }
      }
    }
    return false
  })
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

export const NativeChatInlineMentionHighlight = Extension.create({
  name: 'nativeChatInlineMentionHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<readonly MentionLabelHint[]>({
        key: inlineMentionHighlightKey,
        state: {
          init: () => [],
          apply(tr, prev) {
            const next = tr.getMeta(inlineMentionHighlightKey) as
              | readonly MentionLabelHint[]
              | undefined
            return next ?? prev
          }
        },
        props: {
          decorations(state) {
            const hints = inlineMentionHighlightKey.getState(state) ?? []
            return buildInlineMentionDecorations(state.doc, hints)
          }
        }
      })
    ]
  }
})

export function configureComposerMentionHints(
  editor: Editor | null,
  hints: readonly MentionLabelHint[] | undefined
): void {
  if (!editor) {
    return
  }
  const nextHints = hints ?? []
  const current = inlineMentionHighlightKey.getState(editor.state)
  if (
    current &&
    current.length === nextHints.length &&
    current.every(
      (item, idx) => item.label === nextHints[idx]?.label && item.kind === nextHints[idx]?.kind
    )
  ) {
    return
  }
  const tr = editor.state.tr
    .setMeta(inlineMentionHighlightKey, nextHints)
    .setMeta('addToHistory', false)
    .setMeta('preventUpdate', true)
  editor.view.dispatch(tr)
}
