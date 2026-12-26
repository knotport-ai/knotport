// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { BotIdSchema, type GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import {
  renderDirectBotAvatar,
  resolveRemoteBotAvatar,
  resolveRemoteBotAvatarSrc
} from '../people/ContactChatSystemNotice'
import {
  BotGroupMosaic,
  groupBotAvatarSrc,
  groupBotFaceSrc,
  groupMosaicBots
} from './BotGroupMosaic'
import { BotTurnAvatar } from './BotTurnAvatar'

afterEach(cleanup)

const PICTURE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function teammateBot(uploadedAsset: string | null): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: BotIdSchema.parse('bot_teammate_photo'),
    ownerAccountId: AccountIdSchema.parse('acct_teammate'),
    invitedByAccountId: AccountIdSchema.parse('acct_teammate'),
    displayName: 'Photo',
    avatarDescriptor: {
      source: uploadedAsset ? 'uploaded' : 'generated',
      style: 'gaze-3d',
      seed: 'seed-teammate-photo',
      rendererVersion: 'gaze-3d-v1',
      uploadedAsset,
      version: 1
    },
    agentKind: 'antigravity',
    accessScope: 'participant_conversations',
    mentionableBy: 'members',
    speakingMode: 'conversation',
    membershipState: 'active',
    hostOnline: true,
    joinedAt: '2026-12-25T04:00:00Z',
    leftAt: null
  }
}

/** The only picture drawn, after the first one failed to decode as many times as given. */
function srcAfterFailures(container: HTMLElement, failures: number): string | null | undefined {
  for (let i = 0; i < failures; i += 1) {
    const img = container.querySelector('img')
    if (img) {
      fireEvent.error(img)
    }
  }
  return container.querySelector('img')?.getAttribute('src')
}

it('draws the picture a teammate shared for their bot in groups, and its face if it fails to decode', () => {
  const member = teammateBot(PICTURE)
  expect(groupBotAvatarSrc(member)).toBe(PICTURE)

  const { container } = render(<BotGroupMosaic members={groupMosaicBots([member], [])} />)
  expect(srcAfterFailures(container, 0)).toBe(PICTURE)
  expect(srcAfterFailures(container, 1)).toBe(groupBotFaceSrc(member))
})

it('draws it in direct chats too, with the same face behind it', () => {
  const member = teammateBot(PICTURE)
  expect(resolveRemoteBotAvatarSrc(member, undefined)).toBe(PICTURE)

  const { container } = render(
    <>{renderDirectBotAvatar(undefined, resolveRemoteBotAvatar(member, undefined), 'Photo')}</>
  )
  expect(srcAfterFailures(container, 0)).toBe(PICTURE)
  expect(srcAfterFailures(container, 1)).toBe(groupBotFaceSrc(member))
})

it('falls back to the face on a delegation line when the picture fails to decode', () => {
  const member = teammateBot(PICTURE)
  const { container } = render(
    <BotTurnAvatar
      bot={{ name: 'Photo', src: PICTURE, fallbackSrc: groupBotFaceSrc(member), fallback: 'P' }}
      state="idle"
      thinking={false}
    />
  )
  expect(srcAfterFailures(container, 0)).toBe(PICTURE)
  expect(srcAfterFailures(container, 1)).toBe(groupBotFaceSrc(member))
})

it('shows the face when no picture arrives, or only a reference to one the server keeps', () => {
  for (const asset of [null, `knotport-picture:${'ab'.repeat(32)}`]) {
    const member = teammateBot(asset)
    expect(groupBotAvatarSrc(member)).toBe(groupBotFaceSrc(member))
    expect(resolveRemoteBotAvatar(member, undefined)).toEqual({
      src: groupBotFaceSrc(member),
      faceSrc: groupBotFaceSrc(member)
    })
  }
})
