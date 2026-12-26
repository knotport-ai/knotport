// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import { botFaceSrc } from '@/components/bots/bot-avatar-image'
import { BotGroupMosaic } from '@/components/bots/BotGroupMosaic'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { DiscussionPairAvatar } from './DiscussionPairAvatar'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  chatMessage,
  discussionDelegation,
  GROUP,
  ORIGIN
} from './discussion-test-data'

const catalog = vi.hoisted((): { bots: unknown[] } => ({ bots: [] }))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => catalog.bots, readBots: () => [] }))
vi.mock('@/lib/bot-group-list', () => ({ useBotGroups: () => [] }))
vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: null, groups: [] })
}))

const PHOTO = 'data:image/png;base64,AAAA'
const bot = (
  id: string,
  name: string,
  overrides: Partial<DelegationParticipantDisplay> = {}
): DelegationParticipantDisplay => ({ kind: 'bot', id, name, ...overrides })

beforeEach(() => {
  catalog.bots = []
  Object.assign(window, { api: {} })
})
afterEach(cleanup)

function halvesOf(sender: DelegationParticipantDisplay, receiver: DelegationParticipantDisplay) {
  const { container } = render(<DiscussionPairAvatar sender={sender} receiver={receiver} />)
  const square = container.querySelector('[data-testid="discussion-pair-avatar"]')!
  return { square, halves: [...square.children] }
}

/** The classes that decide how large and how round an avatar is drawn. */
const shapeOf = (node: Element): string[] =>
  [...node.classList].filter((name) => /^(size-|w-|h-|rounded)/.test(name)).toSorted()

it('is the size, shape and column of the avatar on the message above it', () => {
  const message = chatMessage(1, 'On it.', {
    senderKind: 'bot',
    senderBotId: BOB_BOT,
    kind: 'bot_reply'
  })
  const { container } = render(
    <TooltipProvider>
      <UnifiedGroupChatView
        group={GROUP}
        accountId={ALICE}
        messages={[message, ORIGIN]}
        localBots={[]}
        delegations={[discussionDelegation()]}
        activeRuns={[]}
        onSend={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        onManageMembers={vi.fn()}
      />
    </TooltipProvider>
  )
  const slot = container.querySelector(
    `[data-contact-message="${message.clientId}"]`
  )!.firstElementChild!
  const square = container.querySelector('[data-testid="discussion-pair-avatar"]')!
  expect(shapeOf(square)).toEqual(shapeOf(slot.firstElementChild!))
  expect(shapeOf(square)).toEqual(['rounded-[17%]', 'size-6'])
  expect(square.parentElement!.className).toBe(slot.className)
  expect(square.parentElement!.parentElement!.className).toContain('gap-2.5')
})

it('gives each bot half, drawn from a photo or its generated face', () => {
  const { square, halves } = halvesOf(
    bot('a', 'Finance', { avatarUrl: PHOTO }),
    bot('b', 'Marketing', { avatarSeed: 'seed' })
  )
  expect(square.getAttribute('data-mosaic-grid')).toBe('2x1')
  expect(halves.map((half) => half.querySelector('img')?.getAttribute('src'))).toEqual([
    PHOTO,
    botFaceSrc('seed')
  ])
  for (const half of halves) {
    // Whole and undistorted: each face is the square's size, and the half only crops its sides.
    expect(half.className).toMatch(/justify-center overflow-hidden/)
    const box = half.firstElementChild!
    expect(shapeOf(box)).toEqual(['h-full', 'w-[calc(200%+1px)]'])
    expect(shapeOf(box.firstElementChild!)).toEqual(['rounded-[12%]', 'size-full'])
  }
})

it('is drawn as every pair is, so a two-member group of its size looks the same', () => {
  const { square } = halvesOf(bot('a', 'Finance'), bot('b', 'Marketing'))
  const group = render(
    <BotGroupMosaic
      members={[
        { kind: 'remote-bot', id: 'a', name: 'Finance', src: null },
        { kind: 'remote-bot', id: 'b', name: 'Marketing', src: null }
      ]}
      className="size-6"
    />
  ).container.querySelector('[data-avatar-mosaic]')!
  const layoutOf = (picture: Element) => [
    picture.className,
    ...[...picture.children].flatMap((half) => [half.className, half.firstElementChild!.className])
  ]
  expect(square.hasAttribute('data-avatar-mosaic')).toBe(true)
  expect(layoutOf(square)).toEqual(layoutOf(group))
})

it('falls back to the generated face, then to an initial', () => {
  const { halves } = halvesOf(bot('a', 'Finance', { avatarUrl: PHOTO }), bot('b', 'Marketing'))
  fireEvent.error(halves[0]!.querySelector('img')!)
  expect(halves[0]!.querySelector('img')?.getAttribute('src')).toBe(botFaceSrc('a'))
  for (const half of halves) {
    fireEvent.error(half.querySelector('img')!)
  }
  expect(halves.map((half) => half.textContent)).toEqual(['F', 'M'])
})

it("draws this computer's own bot as its messages do", () => {
  const own = { id: ALICE_BOT, name: 'Finance', avatar: null }
  catalog.bots = [own]
  const { halves } = halvesOf(
    bot(ALICE_BOT, 'Finance', { avatarUrl: PHOTO }),
    bot(BOB, 'Marketing')
  )
  expect(halves[0]!.querySelector('img')?.getAttribute('src')).toBe(botFaceSrc(ALICE_BOT))
})
