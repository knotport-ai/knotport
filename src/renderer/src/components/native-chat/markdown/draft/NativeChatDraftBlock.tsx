import { useTranslate } from '@/i18n/use-translate'
import { NativeChatMarkdown } from '../NativeChatMarkdown'
import { NativeChatCodeBlock } from '../code/NativeChatCodeBlock'
import { NativeChatDraftCopyButton } from './NativeChatDraftCopyButton'

/** A mail or message to send elsewhere, on the surface and under the header every code block has. */
export function NativeChatDraftBlock({
  source,
  settled
}: {
  source: string
  settled: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-native-chat-draft=""
      className="my-3 min-w-0 max-w-full overflow-hidden rounded-lg bg-chat-code-surface"
    >
      <div className="flex h-7.5 items-center justify-between gap-2 px-3">
        <span
          // Chrome, not the message's words: Find counts what the message says.
          data-native-chat-find-skip
          className="min-w-0 truncate font-sans text-xs text-chat-foreground-faint select-none"
        >
          {t('components.native-chat.draft.label', 'Draft')}
        </span>
        <NativeChatDraftCopyButton source={source} ready={settled && source.trim() !== ''} />
      </div>
      <div className="px-3.5 pt-0.5 pb-3">
        <NativeChatMarkdown
          content={source}
          variant="document"
          className="text-sm"
          streaming={!settled}
          renderCodeBlock={NativeChatCodeBlock}
        />
      </div>
    </div>
  )
}
