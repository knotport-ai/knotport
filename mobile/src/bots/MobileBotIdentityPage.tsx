// Name and picture: the desktop header's rename and picture menu on one page. Everything, a picked photo
// included, saves on Done, so Cancel keeps the picture: an upload overwrites the bot's only copy.
import { useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { ImageUp, ScanFace } from 'lucide-react-native'
import { isUploadAvatar } from '../../../src/shared/bot-avatar'
import { BOT_NAME_MAX_LENGTH } from '../../../src/shared/bot-types'
import type { BotUpdateParams } from '../../../src/shared/rpc-contract/bots-params'
import { TextField } from '../components/composer-input/TextField'
import { ListGroup, ListRow } from '../components/list/ListGroup'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { ImageLibraryPermissionError } from '../platform/media-picking/media-picker-contract'
import { useMediaPicker } from '../platform/media-picking/media-picker'
import { SettingsNote } from '../settings/settings-screen-frame'
import { spacing } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { BotAvatarPhotoError, botAvatarPngFromPhoto } from './bot-avatar-photo'
import type { SheetBot } from './bot-sheet-operations'
import type { MobileBotAvatarSource } from './host-bot-row-facts'
import { BOT_HERO_FACE, MobileBotAvatar } from './MobileBotAvatar'

type IdentityUpdates = Pick<BotUpdateParams['updates'], 'name' | 'avatar'>

export function MobileBotIdentityPage(props: {
  bot: SheetBot
  avatar: MobileBotAvatarSource
  disabled: boolean
  banner: ReactNode
  onCancel: () => void
  /** Saves the changed fields; resolves true once the host took them. */
  onSave: (updates: IdentityUpdates) => Promise<boolean>
  /** Uploads a square 512 px PNG; resolves true once the host took it. */
  onUpload: (png: string) => Promise<boolean>
  showToast: (message: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const picker = useMediaPicker()
  const { bot } = props
  // As the page opened: only what is changed here is sent, so an edit made elsewhere meanwhile stays.
  const [opened] = useState(() => ({ name: bot.name, uploaded: isUploadAvatar(bot.avatar) }))
  const [name, setName] = useState(opened.name)
  const [photo, setPhoto] = useState<string | null>(null)
  const [face, setFace] = useState(false)
  const [busy, setBusy] = useState(false)
  const onFace = !photo && (face || !opened.uploaded)
  const preview: MobileBotAvatarSource = photo
    ? { kind: 'image', uri: `data:image/png;base64,${photo}` }
    : face
      ? { kind: 'face', botId: bot.id, seed: bot.id }
      : props.avatar
  const trimmed = name.trim()
  const done = async () => {
    if (trimmed === '') {
      return
    }
    const updates: IdentityUpdates = {
      ...(trimmed !== opened.name ? { name: trimmed } : {}),
      ...(face && opened.uploaded && !photo ? { avatar: null } : {})
    }
    const edits = Object.keys(updates).length > 0
    if (!edits && !photo) {
      props.onCancel()
      return
    }
    setBusy(true)
    const ok =
      (!edits || (await props.onSave(updates))) && (!photo || (await props.onUpload(photo)))
    setBusy(false)
    if (ok) {
      props.onCancel()
    }
  }
  const choosePhoto = async () => {
    setBusy(true)
    try {
      const picked = await picker.pickImage('library')
      if (!picked) {
        return
      }
      setPhoto(await botAvatarPngFromPhoto(picked))
      setFace(false)
    } catch (error) {
      props.showToast(
        error instanceof BotAvatarPhotoError
          ? error.message
          : error instanceof ImageLibraryPermissionError
            ? t('bots.picture.permissionDenied', 'Photo permission denied')
            : t('bots.picture.unreadable', "Knotport can't read that image. Try PNG or JPEG.")
      )
    } finally {
      setBusy(false)
    }
  }
  const locked = props.disabled || busy
  return (
    <>
      <SheetHeader
        title={t('bots.picture.title', 'Name and picture')}
        leading={{ label: t('common.cancel', 'Cancel'), onPress: props.onCancel }}
        trailing={{
          label: t('common.done', 'Done'),
          onPress: () => void done(),
          disabled: locked || trimmed === '',
          busy
        }}
      />
      {props.banner}
      <View style={styles.hero}>
        <MobileBotAvatar avatar={preview} size={BOT_HERO_FACE} />
      </View>
      <TextField
        value={name}
        onChangeText={setName}
        maxLength={BOT_NAME_MAX_LENGTH}
        editable={!locked}
        accessibilityLabel={t('bots.picture.nameLabel', 'Bot name')}
        returnKeyType="done"
        onSubmitEditing={() => void done()}
      />
      <ListGroup style={styles.photos}>
        <ListRow
          leading={<ImageUp size={18} color={colors.textSecondary} />}
          title={t('avatars.menu.upload', 'Upload a picture')}
          busy={busy}
          disabled={locked}
          onPress={() => void choosePhoto()}
        />
        <ListRow
          leading={<ScanFace size={18} color={colors.textSecondary} />}
          title={t('avatars.menu.useFace', 'Use the generated face')}
          selected={onFace}
          disabled={locked}
          onPress={() => {
            setPhoto(null)
            setFace(true)
          }}
        />
      </ListGroup>
      {bot.slack ? (
        <SettingsNote>
          {t('bots.picture.slackToo', 'Changes your bot’s picture in Slack too.')}
        </SettingsNote>
      ) : null}
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  hero: { alignItems: 'center', paddingTop: spacing.sm, paddingBottom: spacing.lg },
  photos: { marginTop: spacing.lg }
}))
