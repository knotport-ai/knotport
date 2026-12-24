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
import { FileAttachment } from '../../native-chat/files/FileAttachment'
import { FileAttachmentList } from '../../native-chat/files/FileAttachmentList'
import { BOT_ITEM_FILE_CLASS, BOT_ITEM_FILES_CLASS } from './bot-item-file-classes'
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
    <FileAttachmentList layout="embedded" fileCount={paths.length} className={BOT_ITEM_FILES_CLASS}>
      {paths.map((path) => {
        const name = chatTextAttachmentName(
          path,
          t('components.native-chat.composer.pastedTextLabel', 'Pasted text')
        )
        const openPreview =
          openAttachment && isChatAttachmentStorePath(path) && openAttachment.canOpen(path)
            ? () => openAttachment.open(path)
            : null
        return (
          <FileAttachment
            key={path}
            layout="embedded"
            name={name}
            iconName={path}
            className={BOT_ITEM_FILE_CLASS}
            open={{
              href: createNativeChatFileHref(path, 'literal'),
              title: name,
              onOpen: (event) => {
                event.preventDefault()
                handleChatAttachmentClick(event, {
                  path,
                  onLinkClick,
                  openPreview,
                  openBrowserPreview: chatAttachmentBrowserPreview(fileOpen, path)
                })
              }
            }}
          />
        )
      })}
    </FileAttachmentList>
  )
}
