import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { KpUiBlockReader } from '../../../../../shared/kp-ui/compiler/kp-ui-block-reader'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'
import { KpUiBlockContext } from './kp-ui-block-context'
import type { KpUiMessage } from './kp-ui-message-context'
import { KpUiChildren } from './KpUiElement'
import { KpUiBlockMarkdown } from './KpUiReadableBlock'
import { useKpUiDecision } from './use-kp-ui-decision'
import { useKpUiWords } from './use-kp-ui-words'
import './kp-ui-block.css'

/** One visual block of a reply, drawn as it arrives. */
export function KpUiBlockView({
  index,
  source,
  settled,
  growing = false,
  message
}: {
  index: number
  source: string
  settled: boolean
  /** More of the message may still arrive, even once this block has. */
  growing?: boolean
  message: KpUiMessage
}): React.JSX.Element {
  const words = useKpUiWords()
  const [reader] = useState(() => new KpUiBlockReader(index))
  const { root, state: cells } = reader.read(source, settled)
  const { state, readOnly = false } = message
  useLayoutEffect(() => state.declare(index, cells), [state, index, cells])
  const scope = useSyncExternalStore(state.subscribe, state.getReading)
  const { decision, decide } = useKpUiDecision(message, root.id, settled)

  const value = useMemo(
    () => ({
      scope,
      path: '',
      words,
      startOf: state.startOf,
      set: (changes: Parameters<typeof state.set>[0]) => state.set(changes),
      arriving: !settled,
      readOnly,
      decision,
      decide:
        decide &&
        ((button: KpUiElementNode, key: string, from: KpUiScope) =>
          decide(button, key, from, words))
    }),
    [scope, words, state, settled, readOnly, decision, decide]
  )

  // Words alone become Markdown when the block ends, so they are that while they arrive too.
  const onlyWords = cells.length === 0 && !kpUiChildren(root).some(isKpUiElement)
  if (root.degraded || (!settled && onlyWords)) {
    return (
      <KpUiBlockMarkdown
        root={root}
        reading={scope}
        whole
        growing={growing || !settled}
        readOnly={readOnly}
      />
    )
  }
  return (
    <KpUiBlockContext.Provider value={value}>
      <div
        data-kp-ui-block={root.id}
        className="@container my-3 flex min-w-0 max-w-full flex-col gap-3 text-sm leading-[1.45] text-chat-foreground first:mt-0 last:mb-1.5"
      >
        <KpUiChildren node={root} />
      </div>
    </KpUiBlockContext.Provider>
  )
}
