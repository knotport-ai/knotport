import { useContext, useSyncExternalStore } from 'react'
import { botFaceSeed, botUploadVersion } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../../../shared/bots/chief-of-staff-policy'
import { botInitial } from '../../../../../shared/bots/bot-avatar-fallback'
import { BotAvatar, BotAvatarTile } from '../BotAvatar'
import { botFaceSrc } from '../bot-avatar-image'
import {
  BotGroupFacePicturesContext,
  BotItemFaceFolded,
  type BotGroupFacePicture,
  type BotGroupFacePictures
} from './bot-group-face-pictures'

const FACE_CLASS = 'size-4 text-[9px]'
const NO_UPLOAD: BotGroupFacePicture = { subscribe: () => () => {}, read: () => null }

/** The row's bot in a group's merged list, beside its status glyph: item numbers repeat across bots. */
export function BotItemRowFace({ bot }: { bot: Bot }): React.JSX.Element {
  const pictures = useContext(BotGroupFacePicturesContext)
  return (
    <span className="flex h-5 shrink-0 items-center" title={bot.name}>
      {pictures ? (
        <BotPanelFace bot={bot} pictures={pictures} />
      ) : (
        <BotAvatar bot={bot} className={FACE_CLASS} />
      )}
    </span>
  )
}

/** A face whose uploaded picture the panel asks for, so rows mounting as the list scrolls read nothing;
 *  one in a folded row asks for nothing until it shows. */
function BotPanelFace({
  bot,
  pictures
}: {
  bot: Bot
  pictures: BotGroupFacePictures
}): React.JSX.Element {
  const version = botUploadVersion(bot.avatar)
  const folded = useContext(BotItemFaceFolded)
  const handle = version ? pictures.faceOf(bot, version) : NO_UPLOAD
  const picture = folded ? (handle.folded ?? handle) : handle
  const upload = useSyncExternalStore(picture.subscribe, picture.read, picture.read)
  if (isChiefOfStaffBot(bot) && upload === null) {
    return <BotAvatar bot={bot} className={FACE_CLASS} />
  }
  return (
    <BotAvatarTile
      src={upload ?? botFaceSrc(botFaceSeed(bot))}
      fallback={botInitial(bot.name)}
      className={FACE_CLASS}
    />
  )
}
