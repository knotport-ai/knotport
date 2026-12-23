import { File as FileIcon, Image as ImageIcon } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  copyChatAttachmentFromMenu,
  type ChatCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import {
  copyNativeChatImage,
  type NativeChatCopyImage
} from '../../media/images/native-chat-image-copy'

/** Copy image and Copy file, for the attachment that was right-clicked, in every chat's menu. */
export function AttachmentCopyMenuItems({
  image,
  file
}: {
  image?: NativeChatCopyImage
  file?: ChatCopyFile
}): React.JSX.Element {
  const t = useTranslate()
  const sharedImage = file?.kind === 'shared' && file.image
  return (
    <>
      {image || sharedImage ? (
        <DropdownMenuItem
          data-message-menu-copy-image=""
          onSelect={() =>
            void (image ? copyNativeChatImage(image) : copyChatAttachmentFromMenu(file!, 'image'))
          }
        >
          <ImageIcon />
          {t('components.native-chat.composer.copyImage', 'Copy image')}
        </DropdownMenuItem>
      ) : null}
      {file ? (
        <DropdownMenuItem
          data-message-menu-copy-file=""
          onSelect={() => void copyChatAttachmentFromMenu(file, 'file')}
        >
          <FileIcon />
          {t('conversations.messageMenu.copyFile', 'Copy file')}
        </DropdownMenuItem>
      ) : null}
    </>
  )
}
