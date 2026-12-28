import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { KpUiBlockReader } from '../../../../../shared/kp-ui/compiler/kp-ui-block-reader'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiBlock,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import type { KpUiMarkdownWords } from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import { kpUiToCertainMarkdown } from '../../../../../shared/kp-ui/kp-ui-certain-markdown'
import { KpUiMessageState, type KpUiReading } from '../../../../../shared/kp-ui/kp-ui-state'
import { NativeChatCodeBlock } from '../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import type { KpUiMessage } from './kp-ui-message-context'
import { useKpUiWords } from './use-kp-ui-words'

/** Null when the block cannot even be read, whatever about it went wrong. */
function readBlock(source: string, settled: boolean, whole: boolean): KpUiBlock | null {
  try {
    const { root, state } = new KpUiBlockReader(0).read(source, settled)
    // A control's own starting value gives way to a State, and that may be in a block out of sight.
    return { root, state: whole ? state : state.filter(([, kind]) => kind !== 'df') }
  } catch {
    return null
  }
}

/** Empty, or only State for other blocks to read, so nothing of it is missed. */
function saysNothing(root: KpUiElementNode): boolean {
  return kpUiChildren(root).every((child) => !isKpUiElement(child) && child.x.trim() === '')
}

function readableMarkdown(
  root: KpUiElementNode | null,
  reading: KpUiReading,
  words: KpUiMarkdownWords,
  whole: boolean
): string | null {
  try {
    return root && kpUiToCertainMarkdown(root, reading, words, whole)
  } catch {
    return null
  }
}

/**
 * The Markdown a block stands for: its headings, tables and words, or a line that says it is
 * missing. The reader never sees the tags it was written in, nor a figure worked out without what
 * the message's other blocks hold.
 */
export function KpUiBlockMarkdown({
  root,
  reading,
  whole,
  growing,
  readOnly
}: {
  /** Null for a block that could not be read. */
  root: KpUiElementNode | null
  reading: KpUiReading
  /** `reading` has the cells of every block of the message so far. */
  whole: boolean
  /** More of the message may still arrive, and with it what this block lacks. */
  growing: boolean
  /** Its images then stay links until the reader opens one. */
  readOnly: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const words = useKpUiWords()
  const markdown = readableMarkdown(root, reading, words, whole)
  if (markdown?.trim()) {
    return (
      <NativeChatMarkdown
        content={markdown}
        variant="document"
        className="text-sm"
        renderCodeBlock={NativeChatCodeBlock}
        renderImages={!readOnly}
      />
    )
  }
  if (growing || (root && saysNothing(root))) {
    return null
  }
  return (
    <p data-kp-ui-unavailable="" className="text-xs text-chat-foreground-faint">
      {t('components.native-chat.visualUnavailable', 'Visualization unavailable')}
    </p>
  )
}

/** Stands in for a block that cannot be drawn, and still takes its part in the message. */
export function KpUiReadableBlock({
  source,
  settled,
  growing,
  place,
  message
}: {
  source: string
  settled: boolean
  growing: boolean
  /** Its order among the message's blocks, by which a later State replaces an earlier one. */
  place: number
  /** Null where nothing says which message the block belongs to. */
  message: KpUiMessage | null
}): React.JSX.Element {
  const [own] = useState(() => new KpUiMessageState())
  const state = message?.state ?? own
  const whole = message !== null
  const block = useMemo(() => readBlock(source, settled, whole), [source, settled, whole])
  // The other blocks read what this one holds, drawn or not.
  useLayoutEffect(() => {
    if (block) {
      state.declare(place, block.state)
    }
  }, [state, place, block])
  const reading = useSyncExternalStore(state.subscribe, state.getReading)
  return (
    <KpUiBlockMarkdown
      root={block && block.root}
      reading={reading}
      whole={whole}
      growing={growing}
      readOnly={!message || message.readOnly === true}
    />
  )
}
