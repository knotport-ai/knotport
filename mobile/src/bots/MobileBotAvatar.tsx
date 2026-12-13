import { useMemo } from 'react'
import { Image, Text, View } from 'react-native'
import { SvgXml } from 'react-native-svg'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import type { MobileBotAvatarSource } from './host-bot-row-facts'
import { useBotAvatarUpload } from './bot-avatar-uploads'
import { mobileBotFaceSvg } from './mobile-bot-face'

/** A bot at the top of a page (create, identity, import, share); an inline one, beside rows, takes 48. */
export const BOT_HERO_FACE = 72
export const BOT_INLINE_FACE = 48

/** The bot's picture as the desktop sidebar draws it: its upload, else the face generated from its id. */
export function MobileBotAvatar({
  avatar,
  size = 16,
  circular = false
}: {
  avatar: MobileBotAvatarSource
  size?: number
  circular?: boolean
}) {
  const styles = useThemedStyles(stylesSheet)
  const upload = useBotAvatarUpload(
    avatar.kind === 'upload' ? avatar.botId : null,
    avatar.kind === 'upload' ? avatar.avatar : null
  )
  const frame = { width: size, height: size, borderRadius: circular ? size / 2 : size / 4 }
  const faceId = avatar.kind === 'face' || avatar.kind === 'upload' ? avatar.seed : null
  const face = useMemo(() => (faceId ? mobileBotFaceSvg(faceId) : null), [faceId])
  const picture = (uri: string) => (
    <Image source={{ uri }} style={[styles.tile, frame]} accessibilityIgnoresInvertColors />
  )
  if (avatar.kind === 'image') {
    return picture(avatar.uri)
  }
  if (upload) {
    return picture(upload)
  }
  if (face) {
    // An upload still being read shows the face meanwhile, as the desktop does.
    return (
      <View style={[styles.tile, frame]}>
        <SvgXml xml={face} width={size} height={size} />
      </View>
    )
  }
  return (
    <View style={[styles.tile, frame]}>
      <Text style={[styles.letter, { fontSize: Math.round(size * 0.6) }]}>
        {avatar.kind === 'text' ? avatar.text : ''}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised,
    overflow: 'hidden'
  },
  letter: {
    color: colors.textSecondary,
    fontWeight: '600'
  }
}))
