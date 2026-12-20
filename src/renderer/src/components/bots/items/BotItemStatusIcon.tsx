import type { ComponentProps } from 'react'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'

export function BotItemStatusIcon(
  props: Omit<ComponentProps<typeof BotItemStatusGlyph>, 'size'>
): React.JSX.Element {
  return <BotItemStatusGlyph {...props} size="compact" />
}
