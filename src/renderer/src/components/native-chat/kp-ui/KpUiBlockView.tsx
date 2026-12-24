import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { KpUiBlockReader } from '../../../../../shared/kp-ui/compiler/kp-ui-block-reader'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiToMarkdown,
  type KpUiMarkdownWords
} from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import { NativeChatCodeBlock } from '../markdown/code/NativeChatCodeBlock'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'
import { KpUiBlockContext } from './kp-ui-block-context'
import type { KpUiMessage } from './kp-ui-message-context'
import { KpUiChildren } from './KpUiElement'
import { useKpUiDecision } from './use-kp-ui-decision'
import './kp-ui-block.css'

function useKpUiWords(): KpUiMarkdownWords {
  const t = useTranslate()
  return {
    yes: t('components.native-chat.visualBlock.yes', 'Yes'),
    no: t('components.native-chat.visualBlock.no', 'No'),
    tooLarge: t(
      'components.native-chat.visualBlock.tooLarge',
      'This visual was too large to display.'
    ),
    replyToChoose: (label) =>
      t('components.native-chat.visualBlock.replyToChoose', 'Reply “{{label}}” to choose.', {
        label
      })
  }
}

/** One visual block of a reply, drawn as it arrives. */
export function KpUiBlockView({
  index,
  source,
  settled,
  message
}: {
  index: number
  source: string
  settled: boolean
  message: KpUiMessage
}): React.JSX.Element {
  const words = useKpUiWords()
  const [reader] = useState(() => new KpUiBlockReader(index))
  const { root, state: cells } = reader.read(source, settled)
  const { state } = message
  useLayoutEffect(() => state.declare(index, cells), [state, index, cells])
  const scope = useSyncExternalStore(state.subscribe, state.getReading)
  const { decision, decide } = useKpUiDecision(message.messageId, root.id, settled)

  const value = useMemo(
    () => ({
      scope,
      path: '',
      words,
      startOf: state.startOf,
      set: (changes: Parameters<typeof state.set>[0]) => state.set(changes),
      arriving: !settled,
      decision,
      decide:
        decide &&
        ((button: KpUiElementNode, key: string, from: KpUiScope) =>
          decide(button, key, from, words))
    }),
    [scope, words, state, settled, decision, decide]
  )

  if (root.degraded) {
    return (
      <NativeChatMarkdown
        content={kpUiToMarkdown(root, scope, words)}
        variant="document"
        className="text-sm"
        renderCodeBlock={NativeChatCodeBlock}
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
