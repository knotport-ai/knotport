// Every way an alert leaves this computer, over the real controller, delivery service, item store and
// attention host: what a night keeps back, and that nothing changes until it may.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttentionSettings } from '../../shared/attention/attention-settings'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../shared/attention/attention-settings'
import { makeTestBotItem } from '../../shared/bots/bot-item.test-fixture'
import { botItemEventId, type BotItem } from '../../shared/bots/bot-items'
import { AccountIdSchema } from '../../shared/conversations/people'
import { ConversationIdSchema } from '../../shared/conversations/chat-view'
import { getDefaultNotificationSettings } from '../../shared/notifications/notification-settings-defaults'
import type {
  NotificationDispatchRequest,
  NotificationSettings
} from '../../shared/notifications/notification-settings-types'
import { makeTestBot } from '../bots/bot.test-fixture'
import { notifyBotItemQuestion } from '../bots/bot-item-question-notice'
import type { BotItemBotActor } from '../bots/bot-items-input'
import type { BotItemEventRecord } from '../bots/bot-items-schema'
import { BotItemsStore } from '../bots/bot-items-store'
import { createNotificationDeliveryService } from '../notifications/notification-delivery-service'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../runtime/construction/runtime-desktop-surface'
import type { MobileNotificationDispatchEvent } from '../runtime/push/notifications/mobile-notification-event'
import {
  RuntimeMobileNotificationController,
  type MobileNotificationEvent
} from '../runtime/push/notifications/runtime-mobile-notification-controller'
import { ALERT_CHANNELS, type AlertOutcome } from './attention-alert'
import type { AttentionHost } from './attention-host'
import {
  attentionNight,
  cardIds,
  DAY,
  HOUR,
  MORNING,
  NIGHT,
  NOON,
  pushService,
  ZONE,
  type AttentionNight
} from './attention-night.test-fixture'
import { at } from '../../shared/attention/rhythm.test-fixture'

const BOT = makeTestBot({ id: 'bot-a', name: 'Bot builder' })
const ACTOR: BotItemBotActor = { kind: 'bot', botId: BOT.id, chatId: 'chat-home' }

let night: AttentionNight
let items: BotItemsStore
let controller: RuntimeMobileNotificationController
let settings: NotificationSettings
let banners: { title: string; body: string; id?: string }[]
/** Whether this computer can show a banner at all. */
let showing: boolean
let phones: MobileNotificationEvent[]
/** What the push service makes of each event. */
let push: AlertOutcome

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  night = attentionNight()
  items = BotItemsStore.open(night.profile.files.items)
  settings = getDefaultNotificationSettings()
  showing = true
  begin()
  goTo(NIGHT)
})
afterEach(() => {
  setRuntimeDesktopSurface(null)
  items.dispose()
  night.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** The exits as the app has them after a start, with nothing sent yet. */
function begin(): void {
  controller = new RuntimeMobileNotificationController()
  banners = []
  phones = []
  controller.onDispatched((event) => phones.push(event))
  push = 'sent'
  controller.setPushRegistrar(pushService(async () => push))
  setRuntimeDesktopSurface({
    ...getRuntimeDesktopSurface(),
    isAwayForMobileNotifications: () => night.away,
    showNotification: ({ title, body, id }) =>
      showing && banners.push({ title, body, ...(id ? { id } : {}) }) > 0
  })
  night.send = (notices, by, took) => {
    night.gaveOut(notices, by)
    return controller.deliverHeld(notices, by, settings, took)
  }
}

function goTo(now: number): void {
  night.now = now
  vi.setSystemTime(now)
}

function guard(host: AttentionHost): AttentionHost {
  controller.useAttention(host)
  return host
}

const QUESTION = 'Which release goes out first?'
type Urgency = Parameters<typeof notifyBotItemQuestion>[4]

/** A bot's one alert for a question on its item, on its way to the exits. */
function alertFor(
  about: Pick<BotItem, 'uid' | 'number' | 'title'>,
  write: readonly BotItemEventRecord[],
  urgency?: Urgency
): void {
  const asked = write.find(({ kind }) => kind === 'commented')!
  notifyBotItemQuestion(
    { notify: (notice) => controller.dispatchOwnerNotice(notice, settings) },
    BOT,
    makeTestBotItem(about.number, {
      uid: about.uid,
      title: about.title,
      status: 'needs_you',
      question: { eventId: botItemEventId(asked.id), text: QUESTION }
    }),
    write,
    urgency
  )
}

/** A bot puts an item to its owner. */
function asks(uid: string, urgency?: Urgency): void {
  const before = items.get(uid)!.lastEventId
  items.set(
    uid,
    {
      status: 'needs_you',
      ask: { questions: [{ prompt: QUESTION, options: [{ label: 'Yes' }, { label: 'No' }] }] }
    },
    ACTOR,
    night.now
  )
  alertFor(items.get(uid)!, items.events(uid, before, 200), urgency)
}

/** The same, on an item that is only written here, so two runs name the same events. */
function asksOnce(id: number, urgency?: Urgency): void {
  const event = { itemUid: `uid-${id}`, actor: ACTOR, createdAt: night.now, mail: null, action: id }
  alertFor(
    { uid: `uid-${id}`, number: id, title: 'Ship the release' },
    [
      { ...event, id, kind: 'commented', data: { text: QUESTION } },
      { ...event, id: id + 1, kind: 'status', data: { from: 'working', to: 'needs_you' } }
    ],
    urgency
  )
}

function newItem(title = 'Ship the release'): string {
  return items.add(
    {
      ownerBotId: BOT.id,
      chatId: ACTOR.chatId,
      source: { kind: 'home', title: null },
      title,
      status: 'working',
      links: []
    },
    ACTOR,
    night.now
  ).uid
}

function windowOf(host: AttentionHost | undefined, over: { focused?: boolean } = {}) {
  const shown: string[] = []
  const service = createNotificationDeliveryService({
    readNotificationSettings: () => settings,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: delivery asks a window only this.
    findActiveWindow: () => ({ isFocused: () => over.focused ?? false }) as never,
    isWindowVisible: () => false,
    setTrayAttention: () => undefined,
    isNotificationSupported: () => true,
    dispatchMobileNotification: (...sent) => controller.dispatch(...sent),
    readAuthorizationStatus: async () => 'authorized',
    recordDeliveryOutcome: () => undefined,
    deliverNative: (_request, options) => {
      shown.push(options.title)
      return { delivered: true }
    },
    platform: 'linux',
    now: () => night.now,
    attention: host
  })
  return { service, shown }
}
/** A person's message, as a window tells of it. */
const written = (over: Partial<NotificationDispatchRequest> = {}): NotificationDispatchRequest => ({
  source: 'conversation',
  attentionKey: 'chat-1',
  conversation: {
    target: {
      accountId: AccountIdSchema.parse('account-owner'),
      conversationId: ConversationIdSchema.parse('00000000-0000-4000-8000-000000000001')
    },
    title: 'Sam Rivers',
    preview: 'Lunch?'
  },
  ...over
})
const finished = (
  over: Partial<NotificationDispatchRequest> = {}
): NotificationDispatchRequest => ({
  source: 'agent-task-complete',
  worktreeId: 'repo::/work/api',
  worktreeLabel: 'api',
  repoLabel: 'acme',
  notificationId: 'turn-1',
  attentionKey: 'turn-1',
  agentState: 'done',
  ...over
})

describe('a bot’s question at night', () => {
  it('waits with holding on, and comes with the morning’s one alert', async () => {
    const host = guard(await night.knowing())
    asks(newItem())
    await host.tick()
    expect(banners).toEqual([])
    expect(phones).toEqual([])

    goTo(MORNING)
    await host.tick()
    await host.tick()
    expect(banners).toEqual([
      { id: 'attention-wake:1', title: 'While you were away', body: 'Bot builder asked you' }
    ])
    expect(phones).toHaveLength(1)
    expect(phones[0]).toMatchObject({ source: 'plugin', title: 'While you were away' })
    expect((await host.card())?.alerts).toMatchObject([
      { category: 'questions', detail: expect.stringContaining('Ship the release') }
    ])
  })

  it('is let go once the owner answered it on another device', async () => {
    const host = guard(await night.knowing())
    const uid = newItem()
    const open = newItem('Pick a name')
    asks(uid)
    asks(open)
    items.ownerComment(uid, 'Yes', { kind: 'owner' }, [], night.now)
    goTo(MORNING)
    await host.tick()
    expect((await host.card())?.alerts).toMatchObject([
      { detail: expect.stringContaining('Pick a name') }
    ])
    items.ownerComment(open, 'No', { kind: 'owner' }, [], night.now)
    await host.tick()
    expect(await host.card()).toBeNull()
    expect(banners).toHaveLength(1)
  })

  it('gives way to the next question on the same item', async () => {
    const host = guard(await night.knowing())
    const uid = newItem()
    asks(uid)
    goTo(NIGHT + HOUR)
    asks(uid)
    goTo(MORNING)
    await host.tick()
    expect(await cardIds(host)).toHaveLength(1)
  })

  it('goes out an hour before it expires, by itself and once', async () => {
    const host = guard(await night.knowing())
    const deadlineAt = at(ZONE, DAY, '05:30')
    asks(newItem(), { deadlineAt })
    goTo(deadlineAt - HOUR - 1)
    await host.tick()
    expect(banners).toEqual([])
    goTo(deadlineAt - HOUR)
    await host.tick()
    goTo(MORNING)
    await host.tick()
    expect(banners).toEqual([
      {
        id: expect.stringContaining('bot-item-ask:'),
        title: 'Bot builder asked you',
        body: expect.stringContaining('Ship the release')
      }
    ])
    expect(phones).toHaveLength(1)
  })

  it('comes at once when its goal may speak in quiet hours, or no time is left', async () => {
    guard(await night.knowing())
    asks(newItem(), { ownerAsked: true, deadlineAt: NOON })
    asks(newItem(), { deadlineAt: NIGHT + HOUR })
    expect(banners).toHaveLength(2)
  })
})

/** Every kind of alert, sent to every exit at each of these hours, and all that came of it. */
async function everyExit(host: AttentionHost | undefined) {
  begin()
  if (host) {
    guard(host)
  }
  const { service, shown } = windowOf(host)
  const results: unknown[] = []
  for (const [index, now] of [NIGHT, MORNING, NOON, NIGHT + 20 * HOUR].entries()) {
    goTo(now)
    asksOnce(index * 10 + 1)
    asksOnce(index * 10 + 5, { deadlineAt: now + 8 * HOUR })
    controller.dispatchOwnerNotice(
      { id: `access-${index}`, title: 'Access', body: 'Someone asks', desktop: false },
      settings
    )
    controller.dispatchOwnerNotice(
      { id: `failed-${index}`, title: 'Failed', body: 'No folder', phone: false },
      settings
    )
    // The same notice again within its cooldown goes nowhere.
    controller.dispatchOwnerNotice(
      { id: `failed-${index}`, title: 'Failed', body: 'No folder' },
      settings
    )
    results.push(
      await controller.dispatchPlugin({ pluginId: 'acme.build', title: `Built ${index}` })
    )
    controller.dispatch({
      type: 'notification',
      emittedAt: now,
      source: 'agent-task-complete',
      title: 'Done',
      body: 'All of it',
      notificationId: `host-${index}`
    })
    const id = `turn-${index}`
    results.push(
      await service.dispatch(finished({ notificationId: id, attentionKey: id })),
      await service.dispatch(finished({ notificationId: id, attentionKey: id })),
      await service.dispatch(finished({ source: 'test' })),
      await service.dispatch(finished({ source: 'terminal-bell', attentionKey: `bell-${index}` })),
      await service.dispatch(
        finished({ agentState: 'waiting', attentionKey: `ask-${index}`, notificationId: undefined })
      )
    )
    await host?.tick()
  }
  // Each controller numbers its events under an epoch of its own.
  return {
    results,
    shown,
    banners,
    phones: phones.map((event) => ({ ...event, notificationEpoch: '' }))
  }
}

describe('nothing changes at any exit', () => {
  /** As the app was before it had attention rules: the same alerts through exits that ask nobody. */
  async function sameAsBefore(attention: AttentionSettings, days: number): Promise<void> {
    const before = await everyExit(undefined)
    expect(before.phones.length).toBeGreaterThan(20)
    expect(before.banners.length).toBeGreaterThan(10)
    goTo(NIGHT)
    night.settings = attention
    const host = await night.knowing(days)
    expect(await everyExit(host)).toEqual(before)
    expect(night.store.state()).toMatchObject({ waiting: [], wakes: [] })
    expect(await host.card()).toBeNull()
  }

  it('while holding is off, however well the owner’s nights are known', () =>
    sameAsBefore(ATTENTION_SETTINGS_DEFAULTS, 42))

  it('in the first week with holding on', () =>
    sameAsBefore({ ...ATTENTION_SETTINGS_DEFAULTS, holding: true }, 6))
})

describe.each([
  ['can’t be read', 'state'],
  ['takes nothing', 'hold']
])('what comes anew as the disk %s goes out, and leaves what waited', (_, op) => {
  const EXITS = {
    'a window': (host: AttentionHost) => windowOf(host).service.dispatch(finished()),
    'an agent here': () =>
      controller.dispatch({
        type: 'notification',
        source: 'agent-task-complete',
        title: 'Done',
        body: '',
        notificationId: 'turn-1',
        attentionKey: 'turn-1'
      }),
    'a notice': () =>
      controller.dispatchOwnerNotice(
        { id: 'failed', title: 'Failed', body: 'No folder' },
        settings
      ),
    'a plugin': () => controller.dispatchPlugin({ pluginId: 'acme.build', title: 'Built' })
  }
  const DESKTOP = { desktop: true, phone: false }
  const PHONE = { desktop: false, phone: true }

  it.each<[keyof typeof EXITS, string, boolean, AlertOutcome, typeof PHONE | null]>([
    ['a window', 'for the phones they did not reach', true, 'failed', PHONE],
    ['a window', 'for nobody once it went both ways', true, 'sent', null],
    ['an agent here', 'for the phones they did not reach', true, 'failed', PHONE],
    ['an agent here', 'for nobody once the phones had it', true, 'sent', null],
    ['a notice', 'for the phones they did not reach', true, 'failed', PHONE],
    ['a notice', 'for the banner it did not get', false, 'sent', DESKTOP],
    ['a notice', 'for nobody once it went both ways', true, 'sent', null],
    ['a plugin', 'for the phones they did not reach', true, 'failed', PHONE],
    ['a plugin', 'for the banner it did not get', false, 'sent', DESKTOP],
    ['a plugin', 'for nobody once it went both ways', true, 'sent', null]
  ])('%s: %s', async (exit, __, shows, pushed, left) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    goTo(NOON)
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + 2 * HOUR }
    await EXITS[exit](guard(night.start()))
    expect(night.store.state().waiting).toHaveLength(1)
    expect([banners, phones]).toEqual([[], []])

    goTo(NOON + HOUR)
    const host = guard(night.restart())
    night.broken.add(op)
    showing = shows
    push = pushed
    await EXITS[exit](host)
    expect(phones).toHaveLength(1)
    night.broken.clear()
    await host.tick()
    const { waiting } = night.store.state()
    expect(waiting.map(({ to }) => to)).toEqual(left ? [left] : [])
    expect((await host.view()).waiting).toHaveLength(waiting.length)
  })
})

describe('what a window shows', () => {
  it('waits at night for the desktop and the phones alike', async () => {
    const host = guard(await night.knowing())
    const { service, shown } = windowOf(host)
    expect(await service.dispatch(finished())).toEqual({ delivered: false, reason: 'held' })
    expect(shown).toEqual([])
    expect(phones).toEqual([])
    goTo(MORNING)
    await host.tick()
    expect(await cardIds(host)).toEqual(['turn-1'])
    expect(banners).toHaveLength(1)
  })

  const doNotDisturb = (hours = 2): void => {
    goTo(NOON)
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + hours * HOUR }
  }

  it('keeps the owner’s phone quiet too when they asked for it, with that very chat in view', async () => {
    const host = guard(await night.knowing())
    settings = { ...settings, suppressWhenFocused: true }
    const inView = finished({ isActiveWorktree: true })
    const { service, shown } = windowOf(host, { focused: true })
    goTo(NOON)
    night.away = false
    expect(await service.dispatch(inView)).toMatchObject({ reason: 'suppressed-focus' })
    expect(phones).toHaveLength(1)

    doNotDisturb()
    const next = { ...inView, notificationId: 'turn-2', attentionKey: 'turn-2' }
    expect(await service.dispatch(next)).toEqual({ delivered: false, reason: 'held' })
    expect(phones).toHaveLength(1)
    goTo(NOON + 2 * HOUR)
    await host.tick()
    // It was in view here, so only the phone hears of it afterwards.
    expect(phones).toHaveLength(2)
    expect([banners, shown]).toEqual([[], []])
  })

  it('shows the answer a person waits for at once, and keeps other messages back', async () => {
    const { service, shown } = windowOf(guard(await night.knowing()))
    expect(await service.dispatch(written({ attentionKey: 'plain' }))).toMatchObject({
      reason: 'held'
    })
    expect(await service.dispatch(written({ ownerAsked: true }))).toEqual({ delivered: true })
    expect(shown).toHaveLength(1)
  })

  it('never tells a phone of a chat between people, nor anywhere what is muted there', async () => {
    const host = guard(await night.knowing())
    const { service } = windowOf(host)
    await service.dispatch(written())
    goTo(MORNING)
    await host.tick()
    expect(banners).toMatchObject([{ body: 'Sam Rivers' }])
    expect(phones).toEqual([])

    goTo(NIGHT + 24 * HOUR)
    settings = { ...settings, mutedNotificationSourceIds: ['ssh:build'] }
    await service.dispatch(finished({ notificationSourceId: 'ssh:build' }))
    goTo(MORNING + 24 * HOUR)
    await host.tick()
    expect(banners).toHaveLength(1)
    expect(phones).toHaveLength(1)
  })

  it('leaves the phone to the host that told it, and gives both out as one', async () => {
    const host = guard(await night.knowing())
    const { service } = windowOf(host)
    await service.dispatch(finished({ mobileDeliveredByHost: true }))
    expect(night.store.state().waiting).toMatchObject([{ to: { desktop: true, phone: false } }])
    controller.dispatch({
      type: 'notification',
      source: 'agent-task-complete',
      title: 'Done',
      body: 'All of it',
      notificationId: 'turn-1',
      attentionKey: 'turn-1'
    })
    goTo(MORNING)
    await host.tick()
    expect([banners.length, phones.length]).toEqual([1, 1])
  })

  it('is told it waits only once it is on disk', async () => {
    const host = guard(await night.knowing())
    night.lastWords.add('hold')
    let told = false
    const { service } = windowOf(host)
    void Promise.resolve(service.dispatch(finished())).then(() => (told = true))
    await vi.waitFor(() => expect(night.store.state().waiting).toHaveLength(1))
    expect(told).toBe(false)
    expect(phones).toEqual([])
  })

  it('keeps the phone’s when only the window’s own could not be put away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = guard(await night.knowing())
    // The host this chat runs on told the phones by itself, and that waits on disk.
    controller.dispatch({
      type: 'notification',
      source: 'agent-task-complete',
      title: 'Done',
      body: 'All of it',
      notificationId: 'turn-1',
      attentionKey: 'turn-1'
    })
    const forPhones = [{ id: 'turn-1', to: { desktop: false, phone: true } }]
    await vi.waitFor(() => expect(night.store.state().waiting).toMatchObject(forPhones))
    night.broken.add('hold')
    const { service, shown } = windowOf(host)
    expect(await service.dispatch(finished({ mobileDeliveredByHost: true }))).toEqual({
      delivered: true
    })
    expect(shown).toHaveLength(1)
    expect(phones).toEqual([])
    night.broken.clear()
    expect(night.store.state().waiting).toMatchObject(forPhones)

    goTo(MORNING)
    await host.tick()
    expect([banners, phones.length]).toEqual([[], 1])
  })

  it('goes both ways after all when it could not be put away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = guard(await night.knowing())
    night.broken.add('hold')
    const { service, shown } = windowOf(host)
    expect(await service.dispatch(finished())).toEqual({ delivered: true })
    expect(shown).toHaveLength(1)
    // Its own words, as it would have had them; what waits keeps none of them.
    expect(phones).toMatchObject([{ source: 'agent-task-complete', worktreeId: 'repo::/work/api' }])
  })

  it('never waits for a test, for what is switched off, or for someone looking right at it', async () => {
    const host = guard(await night.knowing())
    const { service, shown } = windowOf(host)
    expect(await service.dispatch(finished({ source: 'test' }))).toEqual({ delivered: true })
    expect(shown).toHaveLength(1)
    settings = { ...settings, agentTaskComplete: false }
    expect(await service.dispatch(finished())).toMatchObject({ reason: 'source-disabled' })
    settings = { ...settings, agentTaskComplete: true, suppressWhenFocused: true }
    const focused = windowOf(host, { focused: true })
    night.away = false
    expect(await focused.service.dispatch(finished({ isActiveWorktree: true }))).toMatchObject({
      reason: 'suppressed-focus'
    })
    expect(night.store.state().waiting).toEqual([])
    expect(await cardIds(host)).toEqual([])
    // A window left in front of nobody all night: only the phone would have rung.
    night.away = true
    const left = finished({ isActiveWorktree: true, attentionKey: 'left', notificationId: 'left' })
    expect(await focused.service.dispatch(left)).toMatchObject({ reason: 'held' })
    expect(night.store.state().waiting).toMatchObject([{ to: { desktop: false, phone: true } }])
  })
})

describe('an alert that waits', () => {
  const told = (
    over: Partial<MobileNotificationDispatchEvent> = {}
  ): MobileNotificationDispatchEvent => ({
    type: 'notification',
    source: 'agent-task-complete',
    title: 'Allow?',
    body: 'rm build',
    notificationId: 'same',
    ...over
  })

  it('is gone once a phone or another window dismissed it', async () => {
    const host = guard(await night.knowing())
    controller.dispatch(told())
    controller.dismiss('same')
    goTo(MORNING)
    await host.tick()
    expect(banners).toEqual([])
    expect(await host.card()).toBeNull()
  })

  it('is gone once its prompt was answered in the chat', async () => {
    const host = guard(await night.knowing())
    const scope = {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'folder',
      workspaceKind: 'folder'
    } as const
    controller.dispatch(
      told({
        structuredOrigin: {
          scope,
          sessionId: 'chat',
          journalCursor: { epoch: 'one', sequence: 1 },
          cause: { kind: 'prompt', promptId: 'A' }
        }
      })
    )
    const state = { scope, sessionId: 'chat', executionHost: undefined }
    controller.reconcileStructuredPromptAttention({ ...state, pendingPromptIds: ['A'] })
    await host.tick()
    expect((await host.view()).waiting).toHaveLength(1)
    controller.reconcileStructuredPromptAttention({ ...state, pendingPromptIds: [] })
    expect((await host.view()).waiting).toEqual([])
  })

  it('keeps no word an agent wrote, on disk or for the window', async () => {
    const host = guard(await night.knowing())
    controller.dispatch(told({ body: 'the agent’s own words' }))
    const { service } = windowOf(host)
    await service.dispatch(finished({ agentLastAssistantMessage: 'the agent’s own words' }))
    const { waiting } = await host.view()
    expect(waiting).toHaveLength(2)
    expect(JSON.stringify([waiting, night.store.state()])).not.toContain('own words')
  })

  it('goes out right away when it can’t be kept, only where it would have gone', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    guard(await night.knowing())
    night.broken.add('hold')
    controller.dispatchOwnerNotice(
      { id: 'here', title: 'Failed here', body: '', phone: false },
      settings
    )
    controller.dispatchOwnerNotice(
      { id: 'phone', title: 'Someone asks', body: '', desktop: false },
      settings
    )
    controller.dispatch(told({ notificationId: 'agent' }))
    await vi.waitFor(() => expect(phones).toHaveLength(2))
    expect(banners).toEqual([{ title: 'Failed here', body: '' }])
    expect(phones).toMatchObject([{ title: 'Someone asks' }, { title: 'Allow?', body: 'rm build' }])
    begin()
    guard(await night.knowing())
    controller.dispatchOwnerNotice({ id: 'one', title: 'Failed', body: 'No folder' }, settings)
    await vi.waitFor(() => expect(banners).toEqual([{ title: 'Failed', body: 'No folder' }]))
    expect(phones).toHaveLength(1)
  })

  it('stays unsent for a plugin, which is told so', async () => {
    guard(await night.knowing())
    expect(await controller.dispatchPlugin({ pluginId: 'acme', title: 'Built' })).toEqual({
      delivered: false
    })
    expect(phones).toEqual([])
  })
})

describe('someone’s request to use a bot, while the owner asked for quiet', () => {
  const asks = (expiresAt: number, id: string): void =>
    void controller.dispatchOwnerNotice(
      {
        id,
        title: `${id} asked to use Docs`,
        body: '',
        desktop: false,
        attention: { category: 'approvals', deadlineAt: expiresAt }
      },
      settings
    )

  it('rings the phone at once when it runs out soon, else an hour before it does', async () => {
    goTo(NOON)
    night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + 2 * HOUR }
    const host = guard(await night.knowing())
    asks(NOON + 20 * 60_000, 'Kim')
    asks(NOON + 90 * 60_000, 'Lee')
    asks(NOON + 9 * HOUR, 'Ana')
    expect(phones).toMatchObject([{ title: 'Kim asked to use Docs' }])
    goTo(NOON + 30 * 60_000)
    await host.tick()
    expect(phones).toMatchObject([{}, { title: 'Lee asked to use Docs' }])
    goTo(NOON + 2 * HOUR)
    await host.tick()
    expect(phones).toMatchObject([{}, {}, { title: 'While Do Not Disturb was on' }])
    expect(banners).toEqual([])
  })
})

describe('a stop between the banner and its receipt', () => {
  it('leaves one of them: the second has the id of the first, and phones let that go', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    controller.configureDismissalStore(night.profile.folder)
    const host = guard(await night.knowing())
    asks(newItem())
    night.broken.add('delivered')
    goTo(MORNING)
    await host.tick()
    await guard(night.restart()).tick()
    await guard(night.restart()).tick()
    expect(banners.map(({ id }) => id)).toEqual(['attention-wake:1', 'attention-wake:1'])
    expect(phones).toMatchObject([
      { type: 'notification', notificationId: 'attention-wake:1' },
      { type: 'dismiss', dismissedDelivery: { notificationId: 'attention-wake:1' } },
      { type: 'notification', notificationId: 'attention-wake:1' }
    ])
    await controller.closeDismissals()
  })
})

describe('what waited', () => {
  const notice = { id: 'one', title: 'News', body: '' }

  it('goes one way at a time, and says what became of it there', async () => {
    showing = false
    expect(await controller.deliverHeld([notice], 'desktop', settings)).toBe('none')
    showing = true
    expect(await controller.deliverHeld([notice], 'desktop', settings)).toBe('sent')
    expect([banners.length, phones.length]).toEqual([1, 0])
    expect(await controller.deliverHeld([notice], 'phone', settings)).toBe('sent')
    expect([banners.length, phones.length]).toEqual([1, 1])
    settings = { ...settings, enabled: false }
    for (const by of ALERT_CHANNELS) {
      expect(await controller.deliverHeld([notice], by, settings)).toBe('none')
    }
    expect([banners.length, phones.length]).toEqual([1, 1])
  })
})
