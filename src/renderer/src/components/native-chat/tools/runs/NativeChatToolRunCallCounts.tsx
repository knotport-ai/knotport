import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { NATIVE_CHAT_TOOL_ACTIVITY_COPY } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'

/** How a settled run's calls ended other than well: failures in muted rose, apart from those Stop cut short. */
export function NativeChatToolRunCallCounts({
  failed,
  interrupted
}: {
  failed: number
  interrupted: number
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {failed > 0 ? (
        <RunCount
          className="text-chat-process-failed"
          label={t(
            'components.native-chat.tool.failedCallsLabel',
            NATIVE_CHAT_TOOL_ACTIVITY_COPY.failedCallsLabel,
            { value0: failed }
          )}
          text={t(
            'components.native-chat.tool.failedCount',
            NATIVE_CHAT_TOOL_ACTIVITY_COPY.failedCount,
            { value0: failed }
          )}
        />
      ) : null}
      {interrupted > 0 ? (
        <RunCount
          label={t(
            'components.native-chat.tool.interruptedCallsLabel',
            NATIVE_CHAT_TOOL_ACTIVITY_COPY.interruptedCallsLabel,
            { value0: interrupted }
          )}
          text={t(
            'components.native-chat.tool.interruptedCount',
            NATIVE_CHAT_TOOL_ACTIVITY_COPY.interruptedCount,
            { value0: interrupted }
          )}
        />
      ) : null}
    </>
  )
}

/** Outside the sentence's truncation, so a narrow pane cannot hide an outcome. */
function RunCount({
  text,
  label,
  className
}: {
  text: string
  label: string
  className?: string
}): React.JSX.Element {
  return (
    <span className={cn('-ml-0.5 shrink-0 tabular-nums', className)}>
      <span className="sr-only">, {label}</span>
      <span aria-hidden>· {text}</span>
    </span>
  )
}
