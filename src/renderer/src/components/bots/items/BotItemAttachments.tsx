import { basename } from '@/lib/path'
import type { BotItemCommentImage } from '../../../../../shared/bots/bot-items'
import { isAgentInlineImagePath } from '../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { BotItemCommentFiles } from './BotItemCommentFiles'
import { BotItemCommentImages } from './BotItemCommentImages'

/** A comment's images in its gallery and every other file as a link, in the order written. An HTML
 *  page is a link like the rest, never drawn in the card; it opens where web links do. */
export function BotItemAttachments({
  images,
  paths
}: {
  images: readonly BotItemCommentImage[]
  paths: readonly string[]
}): React.JSX.Element {
  const gallery = [...images]
  const other: string[] = []
  for (const path of paths) {
    if (isAgentInlineImagePath(path)) {
      if (!gallery.some((image) => image.path === path)) {
        gallery.push({ path, name: basename(path), bytes: 0 })
      }
    } else {
      other.push(path)
    }
  }
  return (
    <>
      <BotItemCommentImages images={gallery} />
      <BotItemCommentFiles paths={other} />
    </>
  )
}
