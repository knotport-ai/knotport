import { visibleBotText } from './bot-visible-text'
import { formatPlainTextPreview } from '../text/markdown-preview'

/** A chat's last message as its row's one muted line: links keep their label, code ticks, emphasis,
 *  heading and list marks drop, so the line reads as plain words. */
export function botChatPreviewText(markdown: string): string {
  return formatPlainTextPreview(visibleBotText(markdown))
}
