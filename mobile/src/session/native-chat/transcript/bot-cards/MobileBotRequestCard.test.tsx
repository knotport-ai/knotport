// @vitest-environment happy-dom
import { act } from 'react'
import { create, type ReactTestRenderer } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import {
  createFakeRpcClient,
  rpcSuccess
} from '../../../../mobile-web-shell/test-support/bridge-host-test-fakes'
import { MobileNativeChatMarkdown } from '../message-content/MobileNativeChatMarkdown'
import { MobileBotRequestCard } from './MobileBotRequestCard'
import { MobileBotCardHostContext } from './mobile-bot-card-host'

vi.mock('react-native', () => vi.importActual('react-native-web'))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => null }
}))
vi.mock('../../../../bots/host-bot-store', () => ({
  useHostBotById: () => ({ id: 'review', name: 'Reviewer' }),
  useHostBotStatus: () => 'idle'
}))
vi.mock('../../../../platform/accessibility/use-reduced-motion', () => ({
  useReducedMotionEnabled: () => true
}))
vi.mock('../message-content/MobileNativeChatMarkdown', () => ({
  MobileNativeChatMarkdown: () => null
}))

function makeHost(client: ReturnType<typeof createFakeRpcClient>) {
  return {
    client,
    hostKey: 'host',
    pairedHostId: 'paired',
    hostLabel: 'Studio',
    openBotChat: vi.fn(),
    openBotHome: vi.fn(),
    editOffer: vi.fn()
  }
}

it.each([false, true])('opens a selectable chat Markdown answer (paired = %s)', async (paired) => {
  const client = createFakeRpcClient()
  const host = makeHost(client)
  const answer = 'See the **totals** in the [table](https://example.com/results).'
  let tree!: ReactTestRenderer
  try {
    act(() => {
      tree = create(
        <MobileBotCardHostContext.Provider value={host}>
          <MobileBotRequestCard
            card={{
              purpose: paired ? 'handoff' : 'question',
              toBotId: 'review',
              toBotName: 'Reviewer',
              subject: 'Compare samples',
              messageId: 'request',
              client: paired ? { installationId: 'studio', computer: 'Studio' } : undefined
            }}
            cardId="request"
            timestamp={null}
            fontScale={1.2}
            fallback=""
          />
        </MobileBotCardHostContext.Provider>
      )
    })
    await act(async () => {
      if (paired) {
        client.streams[0]!.emit({ type: 'ready' })
      }
      client.requests[0]!.resolve(rpcSuccess('reply', { outcome: 'answered', answer, mailIds: [] }))
    })
    expect(tree.root.findAllByType(MobileNativeChatMarkdown)).toHaveLength(0)
    const toggle = tree.root.findAll(
      ({ props }) =>
        props.accessibilityState?.expanded === false && typeof props.onPress === 'function'
    )[0]!
    act(() => toggle.props.onPress())
    expect(tree.root.findByType(MobileNativeChatMarkdown).props).toMatchObject({
      content: answer,
      rangeSelectable: true,
      ramp: 'chat',
      textScale: 1.2
    })
  } finally {
    act(() => tree?.unmount())
  }
})
