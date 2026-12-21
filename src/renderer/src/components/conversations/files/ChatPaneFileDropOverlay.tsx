// Calm, borderless Knotport-native drag-and-drop overlay shared across People DM, Private Mode,
// Group Chat, Bot Chat, and Task Item panes.
import { Paperclip } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

export function ChatPaneFileDropOverlay({
  title,
  subtitle,
  nativeChatOverlay = false
}: {
  title?: string
  subtitle?: string
  nativeChatOverlay?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const resolvedTitle = title ?? t('conversations.drop.title', 'Drop files to attach')
  const resolvedSubtitle =
    subtitle ?? t('conversations.drop.subtitle', 'Images, documents, and code files')

  return (
    <div
      data-chat-file-drop-overlay="true"
      data-native-chat-drop-overlay={nativeChatOverlay ? 'true' : undefined}
      className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-chat-canvas/75 backdrop-blur-[2px]"
    >
      <div className="flex flex-col items-center gap-1.5 rounded-2xl bg-surface-raised/95 px-7 py-5 text-center shadow-floating backdrop-blur-md">
        <span className="mb-0.5 flex size-10 items-center justify-center rounded-full bg-foreground/[0.07] text-chat-foreground-strong">
          <Paperclip className="size-4.5" aria-hidden />
        </span>
        <span className="text-sm font-medium text-chat-foreground-strong">{resolvedTitle}</span>
        {resolvedSubtitle ? (
          <span className="text-xs text-muted-foreground">{resolvedSubtitle}</span>
        ) : null}
      </div>
    </div>
  )
}
