// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { ChatCounterpart } from '../../../../shared/bots/bot-chat-activity'
import { BotChatActivityLine, ChatCounterpartFaces } from './BotChatActivityLine'

afterEach(cleanup)

const SCOUT: ChatCounterpart = { kind: 'bot', botId: 'bot_scout', name: 'Scout' }
const PIXEL: ChatCounterpart = { kind: 'bot', botId: 'bot_pixel', name: 'Pixel' }
const ADA: ChatCounterpart = { kind: 'person', accountId: 'acct_ada', name: 'Ada Park' }

it('keeps one counterpart as its own face', () => {
  const { container } = render(<ChatCounterpartFaces counterparts={[SCOUT]} hostId="local" />)
  expect(container.querySelector('[data-avatar-mosaic]')).toBeNull()
  expect(container.textContent).toBe('S')
})

it('splits two between the halves of one square the size of one face', () => {
  const { container } = render(
    <ChatCounterpartFaces counterparts={[SCOUT, PIXEL]} hostId="local" />
  )
  const mosaics = container.querySelectorAll<HTMLElement>('[data-avatar-mosaic]')
  expect(mosaics).toHaveLength(1)
  expect(mosaics[0]!.className).toContain('size-3.5')
  expect(mosaics[0]!.getAttribute('data-mosaic-grid')).toBe('2x1')
  expect(container.querySelectorAll('[data-mosaic-tile]')).toHaveLength(2)
})

it('draws an activity line with several counterparts as one square', () => {
  const { container } = render(
    <BotChatActivityLine activity={{ kind: 'talking', with: [ADA, SCOUT, PIXEL] }} hostId="local" />
  )
  const mosaics = container.querySelectorAll<HTMLElement>('[data-avatar-mosaic]')
  expect(mosaics).toHaveLength(1)
  expect(mosaics[0]!.getAttribute('data-mosaic-grid')).toBe('2x2')
  expect(container.querySelectorAll('[data-mosaic-tile]')).toHaveLength(3)
})
