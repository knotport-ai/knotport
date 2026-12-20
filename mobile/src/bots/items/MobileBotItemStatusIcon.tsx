import Svg, { Circle, Path } from 'react-native-svg'
import {
  BOT_ITEM_GLYPHS,
  BOT_ITEM_GLYPH_DASH,
  BOT_ITEM_GLYPH_RING,
  BOT_ITEM_GLYPH_VIEW_BOX,
  botItemGlyphStrokeWidth,
  type BotItemStatusGlyphKind
} from '../../../../src/shared/bots/bot-item-status-glyphs'
import { useMobileColorScheme } from '../../theme/use-mobile-color-scheme'

export function MobileBotItemStatusIcon({
  status,
  size = 14
}: {
  status: BotItemStatusGlyphKind
  size?: number
}): React.JSX.Element {
  const scheme = useMobileColorScheme()
  const { ring, paths, color } = BOT_ITEM_GLYPHS[status]
  return (
    <Svg
      accessible={false}
      aria-hidden
      width={size}
      height={size}
      viewBox={BOT_ITEM_GLYPH_VIEW_BOX}
      fill="none"
      stroke={color[scheme]}
      strokeWidth={botItemGlyphStrokeWidth(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ring ? (
        <Circle
          {...BOT_ITEM_GLYPH_RING}
          strokeDasharray={ring === 'dashed' ? BOT_ITEM_GLYPH_DASH : undefined}
          strokeLinecap={ring === 'dashed' ? 'butt' : undefined}
        />
      ) : null}
      {paths?.map((path) => (
        <Path key={path} d={path} />
      ))}
    </Svg>
  )
}
