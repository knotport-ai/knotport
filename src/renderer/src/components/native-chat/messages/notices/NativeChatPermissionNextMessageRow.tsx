import { Info } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatNoticeLook } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { nativeChatSwitchNoticeText } from './native-chat-switch-notice-text'

export function NativeChatPermissionNextMessageRow({
  look
}: {
  look: Extract<NativeChatNoticeLook, { kind: 'permission-next-message' }>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="rounded-xl border-0 bg-muted/45 px-3 py-2 text-xs text-chat-foreground-faint dark:bg-muted/35">
      <div className="flex items-start gap-2">
        <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">
          {nativeChatSwitchNoticeText(look, t)}
        </p>
      </div>
    </div>
  )
}
