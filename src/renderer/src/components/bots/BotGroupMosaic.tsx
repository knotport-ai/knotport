import React, { useState } from 'react'
import { Users } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { botRefKey, type BotOnHost } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type {
  GroupBotMemberView,
  GroupConversationView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { personAvatarDescriptorOf } from '../../../../shared/conversations/people-account-wire'
import { PersonAvatar } from '../people/PersonAvatar'
import type { PersonFace } from '../people/people-view-model'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import { botFaceSrc } from './bot-avatar-image'

const MOSAIC_MEMBERS = 9
const NO_PEOPLE: readonly GroupMosaicPersonTile[] = []

export type GroupMosaicPersonTile = {
  id: string
  name: string
  face: PersonFace
}

export type GroupMosaicLocalBot = Pick<Bot, 'id' | 'name' | 'avatar'> &
  Partial<Pick<Bot, 'chiefOfStaff'>> &
  BotOnHost

export type GroupMosaicRemoteBot = {
  kind: 'remote-bot'
  id: string
  name: string
  src: string | null
  fallbackSrc?: string | null
}

export type GroupMosaicBotMember = GroupMosaicLocalBot | GroupMosaicRemoteBot

function isRemoteBotMember(member: GroupMosaicBotMember): member is GroupMosaicRemoteBot {
  return 'kind' in member && member.kind === 'remote-bot'
}

export function isDisplayableAvatarImageUrl(value: string | null | undefined): value is string {
  const trimmed = value?.trim()
  if (!trimmed) {
    return false
  }
  const lower = trimmed.toLowerCase()
  return (
    lower.startsWith('data:image/') || lower.startsWith('https://') || lower.startsWith('http://')
  )
}

/** Resolves a person's avatar URL through the same descriptor rules as the People sidebar so
 *  `knotport-avatar://` markers and non-uploaded URLs become deterministic Glass faces rather than
 *  broken `<img>` elements. */
export function personFaceOf(accountId: string, avatarUrl: string | null): PersonFace {
  const parsed = AccountIdSchema.safeParse(accountId)
  if (!parsed.success) {
    return { kind: 'generated', seed: accountId }
  }
  const descriptor = personAvatarDescriptorOf(avatarUrl, parsed.data)
  if (descriptor.source === 'generated') {
    return { kind: 'generated', seed: descriptor.seed }
  }
  return descriptor.uploadedAsset.toLowerCase().startsWith('data:image/')
    ? { kind: 'picture', src: descriptor.uploadedAsset }
    : { kind: 'generated', seed: accountId }
}

/** Resolves a synced group bot member's Gaze 3D face SVG URL from its synced seed or botId. */
export function groupBotFaceSrc(
  botMember: Pick<GroupBotMemberView, 'botId' | 'avatarDescriptor'>
): string {
  const seed = botMember.avatarDescriptor.seed?.trim() || botMember.botId
  return botFaceSrc(seed)
}

/** Resolves a synced group bot member's primary avatar image URL (uploaded picture when valid, else
 *  its Gaze 3D generated face). */
export function groupBotAvatarSrc(
  botMember: Pick<GroupBotMemberView, 'botId' | 'avatarDescriptor'>
): string {
  const uploaded =
    botMember.avatarDescriptor.source === 'uploaded'
      ? botMember.avatarDescriptor.uploadedAsset?.trim()
      : null
  if (isDisplayableAvatarImageUrl(uploaded)) {
    return uploaded
  }
  return groupBotFaceSrc(botMember)
}

/** Builds ordered bot tiles for a unified group, keeping local bots rich while rendering peer bots
 *  from their synced avatar descriptor in identical order across owner and peer windows. */
export function groupMosaicBots(
  botMembers: readonly GroupBotMemberView[],
  localBots: readonly GroupMosaicLocalBot[]
): GroupMosaicBotMember[] {
  return botMembers
    .filter((bm) => bm.membershipState === 'active')
    .map((bm): GroupMosaicBotMember => {
      const local = localBots.find((b) => b.id === bm.botId)
      if (local) {
        return local
      }
      const fallbackSrc = groupBotFaceSrc(bm)
      const src = groupBotAvatarSrc(bm)
      return {
        kind: 'remote-bot',
        id: bm.botId,
        name: bm.displayName || bm.botId,
        src,
        fallbackSrc: src !== fallbackSrc ? fallbackSrc : null
      }
    })
}

export function groupMosaicPeople(
  members: GroupConversationView['members']
): GroupMosaicPersonTile[] {
  return members
    .filter((m) => m.membershipState === 'active')
    .map((m) => ({
      id: m.accountId,
      name: m.displayName || m.accountId,
      face: personFaceOf(m.accountId, m.avatarUrl)
    }))
}

/** The class every mosaic tile's face takes, with that picture's `cell` corners, to fill its tile. */
export const AVATAR_MOSAIC_CELL_CLASS = 'aspect-square size-full rounded-[12%] text-[9px]'

/** One face of an `AvatarMosaic`, drawn with `AVATAR_MOSAIC_CELL_CLASS`. */
export type AvatarMosaicTile = {
  key: string
  /** Who the face is, for a row that tells its faces apart. */
  member?: string
  face: React.ReactNode
}

/** Several avatars as one picture: Kordi's WeChat-style square tile grid inside a single
 *  rounded-square container — 1 face in 1×1, 2–4 faces in 2×2, 5–9 faces in 3×3 — with every tile
 *  strictly 1:1 square and intact, or a single full rounded-square custom image when `imageUrl`
 *  loads. A group's picture, and an item's when several take part in it. */
export function AvatarMosaic({
  tiles,
  imageUrl = null,
  testId,
  className
}: {
  /** In the order they fill the grid; only the first nine show. */
  tiles: readonly AvatarMosaicTile[]
  /** Optional custom image; overlays the tile grid when valid and loaded. */
  imageUrl?: string | null
  testId?: string
  /** Sizes the square container; 36px by default. */
  className?: string
}): React.JSX.Element {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  const customImageUrl =
    isDisplayableAvatarImageUrl(imageUrl) && failedImageUrl !== imageUrl.trim()
      ? imageUrl.trim()
      : null

  const visible = tiles.slice(0, MOSAIC_MEMBERS)
  const count = visible.length
  const columns = count <= 1 ? 1 : count <= 4 ? 2 : 3
  const rows = columns

  return (
    <span
      aria-hidden
      data-testid={testId}
      data-avatar-mosaic=""
      data-mosaic-grid={count === 0 ? 'empty' : `${columns}x${rows}`}
      className={cn(
        'relative grid size-9 shrink-0 gap-px overflow-hidden rounded-[17%] bg-muted p-[2px]',
        className
      )}
      style={
        count > 0
          ? {
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`
            }
          : undefined
      }
    >
      {count > 0 ? (
        visible.map((tile) => (
          <span
            key={tile.key}
            data-mosaic-tile=""
            data-mosaic-member={tile.member}
            className="min-h-0 min-w-0 aspect-square size-full overflow-hidden rounded-[12%]"
          >
            {tile.face}
          </span>
        ))
      ) : (
        <Users className="m-auto size-1/2 text-muted-foreground" />
      )}
      {customImageUrl ? (
        <img
          src={customImageUrl}
          alt=""
          draggable={false}
          data-mosaic-custom-image=""
          onError={() => setFailedImageUrl(customImageUrl)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  )
}

/** A group's picture: its people, then its bots, as one `AvatarMosaic`, or a single full
 *  rounded-square custom group image when `imageUrl` loads. */
export function BotGroupMosaic({
  members,
  people = NO_PEOPLE,
  imageUrl = null,
  className
}: {
  members: readonly GroupMosaicBotMember[]
  people?: readonly GroupMosaicPersonTile[]
  /** Optional custom group avatar image; overlays the tile grid when valid and loaded. */
  imageUrl?: string | null
  /** Sizes the square container; 36px by default. */
  className?: string
}): React.JSX.Element {
  const tiles: AvatarMosaicTile[] = [
    ...people.map((person) => ({
      key: `p:${person.id}`,
      face: (
        <PersonAvatar
          face={person.face}
          name={person.name}
          cell
          className={AVATAR_MOSAIC_CELL_CLASS}
        />
      )
    })),
    ...members.map((member) =>
      isRemoteBotMember(member)
        ? {
            key: `rb:${member.id}`,
            face: (
              <BotAvatarTile
                src={member.src}
                fallbackSrc={member.fallbackSrc}
                fallback={botInitial(member.name)}
                cell
                className={AVATAR_MOSAIC_CELL_CLASS}
              />
            )
          }
        : {
            key: `b:${botRefKey(member)}`,
            face: <BotAvatar bot={member} cell className={AVATAR_MOSAIC_CELL_CLASS} />
          }
    )
  ]
  return (
    <AvatarMosaic
      tiles={tiles}
      imageUrl={imageUrl}
      testId="bot-group-mosaic"
      className={className}
    />
  )
}
