// Dismiss from a row's menu, the status sheet and a selection, and the one write it makes.
import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBotItem } from '../../../../src/shared/bots/bot-item.test-fixture'
import { BotItemsOwnerDismiss } from '../../../../src/shared/rpc-contract/bots-items-params'
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import { createFakeRpcClient } from '../../mobile-web-shell/test-support/bridge-host-test-fakes'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import { MobileBotItemSheets, type BotItemSheet } from './MobileBotItemSheets'
import { useBotItemMoves, type BotItemMoves } from './use-bot-item-moves'

const host = vi.hoisted(() => ({ takesDismiss: true }))
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 }
}))
vi.mock(
  'lucide-react-native',
  () => new Proxy({}, { get: (_, name) => String(name), has: () => true })
)
vi.mock('../../worktree/execution-hosts/use-route-capability', () => ({
  useRouteCapability: (name: string) => name === 'bots.item-dismiss.v1' && host.takesDismiss
}))
vi.mock('../../i18n/use-mobile-translation', () => ({
  useMobileTranslation:
    () =>
    (_key: string, fallback: string, values: object = {}) =>
      Object.entries(values).reduce((text, [k, v]) => text.replace(`{{${k}}}`, String(v)), fallback)
}))
vi.mock('../../platform/haptics/haptics', () => ({ triggerError: () => {} }))
vi.mock('../../components/nav-bar/PullDownMenu', () => ({ PullDownMenu: 'PullDownMenu' }))
vi.mock('../../components/sheets/ActionSheetModal', () => ({ ActionSheetModal: 'ActionSheet' }))
vi.mock('../../components/sheets/ConfirmModal', () => ({ ConfirmModal: 'ConfirmModal' }))
vi.mock('../../components/sheets/TextInputModal', () => ({ TextInputSheetContent: 'TextInput' }))
vi.mock('../../components/bottom-drawer/BottomDrawer', () => ({ BottomDrawer: 'BottomDrawer' }))
vi.mock('./MobileBotItemStatusIcon', () => ({ MobileBotItemStatusIcon: 'StatusIcon' }))
vi.mock('./MobileBotItemSnoozeSheets', () => ({
  MobileBotItemSnoozeSheets: 'SnoozeSheets',
  snoozeAction: () => []
}))

let tree: ReactTestRenderer | null = null
afterEach(() => {
  act(() => tree?.unmount())
  tree = null
  host.takesDismiss = true
})

const question = { eventId: 'e7', text: 'Which city?', gist: 'Which city?', at: 1 }
const asking = makeTestBotItem(1, { status: 'needs_you', question, title: 'Plan the trip' })
const working = makeTestBotItem(2, { status: 'working' })

/** The Dismiss of the menu or sheet that is up. */
function dismissOf(sheet: BotItemSheet, dismiss: BotItemMoves['dismiss']) {
  act(() => {
    tree?.unmount()
    tree = create(
      createElement(MobileBotItemSheets, {
        sheet,
        setSheet: () => {},
        online: true,
        hostName: 'Example host',
        onSelect: null,
        onOpenChat: () => {},
        moves: { move: async () => true, snooze: async () => true, dismiss }
      })
    )
  })
  const shown = tree!.root.findAll((node) => node.props.visible === true)
  const actions: ActionSheetAction[] = shown.flatMap(
    ({ props }) => props.groups?.flat() ?? props.actions
  )
  return actions.find(({ id }) => id === 'dismiss')
}

it('offers Dismiss for what asks the owner, and only on a host that has it', () => {
  const dismiss = vi.fn(async () => true)
  const row = (item: typeof asking): BotItemSheet => ({
    kind: 'row',
    item,
    anchor: { current: null }
  })
  for (const sheet of [row(asking), { kind: 'status', item: asking } as const]) {
    const action = dismissOf(sheet, dismiss)
    expect(action).toMatchObject({ label: 'Dismiss', hint: 'Without notifying the bot' })
    action!.onPress()
    expect(dismiss).toHaveBeenLastCalledWith([asking])
  }
  const some = dismissOf({ kind: 'move', items: [working, asking] }, dismiss)
  expect(some?.label).toBe('Dismiss 1 in Needs you')
  some!.onPress()
  expect(dismiss).toHaveBeenLastCalledWith([asking])
  expect(dismissOf(row(working), dismiss)).toBeUndefined()
  host.takesDismiss = false
  expect(dismissOf(row(asking), dismiss)).toBeUndefined()
})

it('sends one write naming the question it showed, and says how it went', async () => {
  const client = createFakeRpcClient()
  const showToast = vi.fn()
  let moves!: BotItemMoves
  const Host = () => {
    moves = useBotItemMoves({ client, hostName: 'Example host', showToast })
    return null
  }
  act(() => {
    tree = create(createElement(Host))
  })
  const send = async (askId: string | undefined, reply: RpcResponse) => {
    let landed!: Promise<boolean>
    await act(async () => {
      landed = moves.dismiss([asking], askId)
    })
    const request = client.requests.at(-1)!
    expect(request.method).toBe('bots.items.owner.dismiss')
    expect(BotItemsOwnerDismiss.safeParse(request.args[1]).success).toBe(true)
    await act(async () => request.resolve(reply))
    return { params: request.args[1], landed: await landed }
  }
  expect(await send(undefined, { id: '1', ok: true, result: { items: [] } })).toEqual({
    params: { items: [asking.uid], questionIds: { [asking.uid]: 'e7' } },
    landed: true
  })
  expect(showToast).toHaveBeenLastCalledWith('Dismissed Plan the trip')
  const error = { code: 'item_changed', message: 'It asked something new.' }
  expect(await send('e3', { id: '2', ok: false, error })).toEqual({
    params: { items: [asking.uid], questionIds: { [asking.uid]: 'e3' } },
    landed: false
  })
  expect(showToast).toHaveBeenLastCalledWith('Couldn’t dismiss: It asked something new.')
  expect(client.requests).toHaveLength(2)
})
