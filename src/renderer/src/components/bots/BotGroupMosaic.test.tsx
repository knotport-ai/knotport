// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { readAvatarDrawing } from '../../../../shared/avatars/drawing/animated-avatar'
import { BotIdSchema, type GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { resolveRemoteBotAvatarSrc } from '../people/ContactChatSystemNotice'
import { AVATAR_PRESET_FILES } from './avatar-studio/avatar-preset-files'
import {
  BotGroupMosaic,
  groupBotAvatarSrc,
  groupBotFaceSrc,
  groupMosaicBots,
  personFaceOf,
  remoteBotDrawingSrc,
  type GroupMosaicRemoteBot
} from './BotGroupMosaic'
import { drawnAvatarStill } from './use-drawn-avatar'

afterEach(cleanup)

const makeBot = (id: string, name: string) => ({
  id,
  name,
  hostId: 'local' as const,
  avatar: null
})

const makePerson = (id: string, name: string, avatarUrl: string | null = null) => ({
  id,
  name,
  face: personFaceOf(id, avatarUrl)
})

const makeGroupBotMember = (
  botId: string,
  displayName: string,
  seed: string = botId,
  uploadedAsset: string | null = null
): GroupBotMemberView => ({
  kind: 'bot',
  botId: BotIdSchema.parse(botId),
  ownerAccountId: AccountIdSchema.parse('acct_owner'),
  invitedByAccountId: AccountIdSchema.parse('acct_owner'),
  displayName,
  avatarDescriptor: {
    source: uploadedAsset ? 'uploaded' : 'generated',
    style: 'gaze-3d',
    seed,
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
  joinedAt: '2026-12-09T04:00:00Z',
  leftAt: null
})

describe('BotGroupMosaic', () => {
  it('renders 1 member as an intact 1x1 tile inside the rounded-square container', () => {
    const { container } = render(<BotGroupMosaic members={[makeBot('bot_1', 'Solo')]} />)
    const root = container.querySelector<HTMLElement>('[data-testid="bot-group-mosaic"]')!
    expect(root.getAttribute('data-mosaic-grid')).toBe('1x1')
    expect(root.style.gridTemplateColumns).toBe('repeat(1, minmax(0, 1fr))')
    expect(root.style.gridTemplateRows).toBe('repeat(1, minmax(0, 1fr))')

    const tiles = [...container.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
    expect(tiles).toHaveLength(1)
    expect(tiles[0]!.className).toContain('aspect-square')
  })

  it('renders 2 members as the square split into a left and a right half, each filled by one face', () => {
    const { container } = render(
      <BotGroupMosaic
        people={[makePerson('acct_1', 'Ava')]}
        members={[makeBot('bot_1', 'Finance')]}
        className="size-7 p-px"
      />
    )
    const root = container.querySelector<HTMLElement>('[data-testid="bot-group-mosaic"]')!
    expect(root.getAttribute('data-mosaic-grid')).toBe('2x1')
    expect(root.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))')
    expect(root.style.gridTemplateRows).toBe('repeat(1, minmax(0, 1fr))')
    // Edge to edge: no grid frame, and no padding even when the caller sizes one for a grid.
    expect(root.className).not.toContain('bg-muted')
    expect(root.classList.contains('p-px')).toBe(false)
    expect(root.classList.contains('p-0')).toBe(true)

    const halves = [...container.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
    expect(halves).toHaveLength(2)
    for (const half of halves) {
      expect(half.className).toMatch(/justify-center overflow-hidden/)
      // Each face is the whole square (both halves and the gap between them), cropped to its middle.
      const box = half.firstElementChild!
      expect(box.classList.contains('h-full')).toBe(true)
      expect(box.classList.contains('w-[calc(200%+1px)]')).toBe(true)
      expect(box.querySelector('img')).not.toBeNull()
    }
  })

  it.each([2, 3])('draws %i faces that show only an initial without an outline', (count) => {
    const members = Array.from({ length: count }, (_, i): GroupMosaicRemoteBot => ({
      kind: 'remote-bot',
      id: `bot_${i + 1}`,
      name: `${'ABC'[i]}ot`,
      src: null
    }))
    const { container } = render(<BotGroupMosaic members={members} />)
    const faces = [...container.querySelectorAll<HTMLElement>('[data-mosaic-tile]')].map((tile) =>
      tile.querySelector<HTMLElement>('.size-full')!
    )
    expect(faces.map((face) => face.textContent)).toEqual([...'ABC'].slice(0, count))
    for (const face of faces) {
      expect(face.classList.contains('border')).toBe(false)
      expect(face.classList.contains('border-0')).toBe(true)
    }
  })

  it.each([3, 4])(
    'renders %i members in a Kordi-style 2x2 grid of intact 1:1 tiles without overlap or stretching',
    (count) => {
      const members = Array.from({ length: count }, (_, i) =>
        makeBot(`bot_${i + 1}`, `Bot ${i + 1}`)
      )
      const { container } = render(<BotGroupMosaic members={members} />)
      const root = container.querySelector<HTMLElement>('[data-testid="bot-group-mosaic"]')!
      expect(root.getAttribute('data-mosaic-grid')).toBe('2x2')
      expect(root.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))')
      expect(root.style.gridTemplateRows).toBe('repeat(2, minmax(0, 1fr))')

      const tiles = [...container.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
      expect(tiles).toHaveLength(count)
      for (const tile of tiles) {
        expect(tile.className).toContain('aspect-square')
        expect(tile.className).not.toContain('-ml-')
        expect(tile.className).not.toContain('row-span-2')
      }
    }
  )

  it.each([5, 8, 9, 12])(
    'renders %i members in a 3x3 grid capped at 9 intact 1:1 tiles',
    (count) => {
      const people = Array.from({ length: Math.min(count, 5) }, (_, i) =>
        makePerson(`acct_${i + 1}`, `Person ${i + 1}`)
      )
      const bots = Array.from({ length: Math.max(0, count - people.length) }, (_, i) =>
        makeBot(`bot_${i + 1}`, `Bot ${i + 1}`)
      )
      const { container } = render(<BotGroupMosaic people={people} members={bots} />)
      const root = container.querySelector<HTMLElement>('[data-testid="bot-group-mosaic"]')!
      expect(root.getAttribute('data-mosaic-grid')).toBe('3x3')
      expect(root.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))')
      expect(root.style.gridTemplateRows).toBe('repeat(3, minmax(0, 1fr))')

      const tiles = [...container.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
      expect(tiles).toHaveLength(Math.min(count, 9))
      for (const tile of tiles) {
        expect(tile.className).toContain('aspect-square')
        expect(tile.className).not.toContain('-ml-')
      }
    }
  )

  it('renders a custom group avatar image override and falls back to the grid if the image errors', () => {
    const customUrl = 'data:image/png;base64,iVBORw0KGgo='
    const { container } = render(
      <BotGroupMosaic
        members={[makeBot('bot_1', 'A'), makeBot('bot_2', 'B')]}
        imageUrl={customUrl}
      />
    )
    const overlay = container.querySelector<HTMLImageElement>('[data-mosaic-custom-image]')
    expect(overlay).not.toBeNull()
    expect(overlay?.getAttribute('src')).toBe(customUrl)

    fireEvent.error(overlay!)
    expect(container.querySelector('[data-mosaic-custom-image]')).toBeNull()
    expect(container.querySelectorAll('[data-mosaic-tile]')).toHaveLength(2)
  })

  it('resolves knotport-avatar:// markers and external OAuth URLs like People so no broken img appears', () => {
    const glassMarker =
      'knotport-avatar://dicebear-js-11.2.0/glass/552de48d5d824933a7987bc62d10ffa5?version=1'
    const oauthUrl = 'https://lh3.googleusercontent.com/a/example=s96-c'
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='

    expect(personFaceOf('acct_shu', glassMarker)).toEqual({
      kind: 'generated',
      seed: '552de48d5d824933a7987bc62d10ffa5'
    })
    expect(personFaceOf('acct_ufish', oauthUrl)).toEqual({
      kind: 'generated',
      seed: 'acct_ufish'
    })
    expect(personFaceOf('acct_photo', dataUrl)).toEqual({
      kind: 'picture',
      src: dataUrl
    })

    const people = [
      makePerson('acct_ufish', 'C UFishAI', oauthUrl),
      makePerson('acct_shu', 'Sam York', glassMarker)
    ]
    const remoteBots = groupMosaicBots(
      [makeGroupBotMember('9390b5c9-29f5-4281-8d51-7ce5a1c66f1b', 'nextknotport')],
      []
    )
    const { container } = render(<BotGroupMosaic people={people} members={remoteBots} />)

    const imgs = [...container.querySelectorAll<HTMLImageElement>('img')]
    expect(imgs).toHaveLength(3)
    for (const img of imgs) {
      expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
      expect(img.getAttribute('src')).not.toContain('knotport-avatar://')
    }
  })

  it('falls back cleanly when a tile image fails to load', () => {
    const brokenPicture = 'data:image/png;base64,BROKEN'
    const { container } = render(
      <BotGroupMosaic people={[makePerson('acct_1', 'Shu', brokenPicture)]} members={[]} />
    )
    const img = container.querySelector<HTMLImageElement>('img')!
    expect(img.getAttribute('src')).toBe(brokenPicture)

    fireEvent.error(img)
    const fallbackImg = container.querySelector<HTMLImageElement>('img')
    expect(fallbackImg?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  })
})

describe("another person's bot", () => {
  const fox = drawnAvatarStill(readAvatarDrawing(AVATAR_PRESET_FILES.get('fox'))!, 'idle')

  it('shows the shipped drawing its owner picked, in its group picture and its messages', () => {
    const drawn = makeGroupBotMember('bot_fox', 'Fox', 'bot_fox', 'knotport-drawing:fox')
    const plain = makeGroupBotMember('bot_face', 'Face')
    expect(groupBotAvatarSrc(drawn)).toBe(fox)
    expect(resolveRemoteBotAvatarSrc(drawn, undefined)).toBe(fox)

    const { container } = render(<BotGroupMosaic members={groupMosaicBots([drawn, plain], [])} />)
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
      fox,
      groupBotFaceSrc(plain)
    ])
  })

  it('shows its face for a drawing this app does not ship, or for anything else named like one', () => {
    for (const asset of [
      'knotport-drawing:unicorn',
      'knotport-drawing:../fox',
      'knotport-drawing:',
      'fox'
    ]) {
      const member = makeGroupBotMember('bot_other', 'Other', 'seed-other', asset)
      expect(remoteBotDrawingSrc(member.avatarDescriptor)).toBeNull()
      expect(groupBotAvatarSrc(member)).toBe(groupBotFaceSrc(member))
      expect(resolveRemoteBotAvatarSrc(member, undefined)).toBe(groupBotFaceSrc(member))
    }
    const generated = makeGroupBotMember('bot_generated', 'Generated')
    generated.avatarDescriptor.uploadedAsset = 'knotport-drawing:fox'
    expect(groupBotAvatarSrc(generated)).toBe(groupBotFaceSrc(generated))
  })

  it('still shows an image its directory entry carries', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    const member = makeGroupBotMember('bot_photo', 'Photo', 'bot_photo', png)
    expect(remoteBotDrawingSrc(member.avatarDescriptor)).toBeNull()
    expect(groupBotAvatarSrc(member)).toBe(png)
  })
})
