import { useContext } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { createNativeChatFileHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  chatTextAttachmentName,
  isChatAttachmentStorePath
} from '../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import {
  useNativeChatFileOpen,
  useNativeChatLinkClick
} from '../../native-chat/links/actions/native-chat-link-click-context'
import { handleChatAttachmentClick } from '../../native-chat/media/text/native-chat-attachment-click'
import { ChatAttachmentTypeIcon } from '../../native-chat/files/ChatAttachmentTypeIcon'
import {
  NativeChatAttachmentOpener,
  chatAttachmentBrowserPreview
} from '../../native-chat/media/text/NativeChatTextAttachments'

export function BotItemCommentFiles({
  paths
}: {
  paths: readonly string[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const onLinkClick = useNativeChatLinkClick()
  const fileOpen = useNativeChatFileOpen()
  const openAttachment = useContext(NativeChatAttachmentOpener)
  if (paths.length === 0) {
    return null
  }
  return (
    <div className="mt-1.5 flex flex-wrap gap-2 text-[12.5px] leading-[18px] first:mt-0">
      {paths.map((path) => {
        const name = chatTextAttachmentName(
          path,
          t('components.native-chat.composer.pastedTextLabel', 'Pasted text')
        )
        const openPreview =
          openAttachment && isChatAttachmentStorePath(path) && openAttachment.canOpen(path)
            ? () => openAttachment.open(path)
            : null
        const href = createNativeChatFileHref(path, 'literal')
        return (
          <a
            key={path}
            href={href}
            title={name}
            className="inline-flex min-h-7 min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-foreground/[0.05] px-2.5 py-1 text-foreground/90 transition-colors hover:bg-foreground/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 in-data-[item-activity-tone=owner-action]:bg-background/75 in-data-[item-activity-tone=owner-action]:shadow-[0_1px_1.5px_rgba(15,23,42,0.05)] in-data-[item-activity-tone=owner-action]:hover:bg-background dark:bg-foreground/[0.07] dark:hover:bg-foreground/[0.12] dark:in-data-[item-activity-tone=owner-action]:bg-foreground/[0.075] dark:in-data-[item-activity-tone=owner-action]:shadow-[0_1px_2px_rgba(0,0,0,0.22)] dark:in-data-[item-activity-tone=owner-action]:hover:bg-foreground/[0.13]"
            onClick={(event) => {
              event.preventDefault()
              handleChatAttachmentClick(event, {
                path,
                onLinkClick,
                openPreview,
                openBrowserPreview: chatAttachmentBrowserPreview(fileOpen, path)
              })
            }}
          >
            <ChatAttachmentTypeIcon name={name} className="size-4 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          </a>
        )
      })}
    </div>
  )
}
