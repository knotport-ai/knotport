import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
  AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE
} from '../../../../../../src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import {
  AGENT_SESSION_KNOTPORT_STOP_CAUSES,
  AGENT_SESSION_KNOTPORT_STOP_PRESENTATION,
  type AgentSessionKnotportStopCause
} from '../../../../../../src/shared/agent-session/lifecycle/stopping/agent-session-knotport-stop'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import zh from '../../../../i18n/locales/zh.json'
import { useMobileNativeChatTurnDisclosure } from '../turn-state/use-mobile-native-chat-turn-disclosure'
import { MobileNativeChatNoticeRow } from './MobileNativeChatNoticeRow'
import {
  MobileNativeChatNoticeContext,
  type MobileNativeChatNoticeView
} from './mobile-native-chat-notice-context'

const language = vi.hoisted((): { catalog: unknown } => ({ catalog: null }))

vi.mock('react-native', () => ({
  Animated: { View: 'View' },
  Easing: { linear: null },
  Image: 'Image',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View',
  useColorScheme: () => 'light',
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios }
}))
vi.mock(
  'lucide-react-native',
  () => new Proxy({}, { get: (_, name) => String(name), has: () => true })
)
vi.mock('react-native-svg', () => ({ default: 'Svg', Circle: 'Circle', Path: 'Path' }))
vi.mock('../../../../agents/presentation/AgentStateDot', () => ({ WorkingRing: 'WorkingRing' }))
vi.mock('../messages/MobileNativeChatMessageTime', () => ({
  useMobileNativeChatMessageTimeLabel: (at: number | null | undefined) =>
    at == null ? null : { short: '14:22', full: '2026-12-20 14:22:00' }
}))
vi.mock('../message-content/MobileNativeChatMarkdown', () => ({
  MobileNativeChatMarkdown: 'Markdown'
}))
vi.mock('../viewport/MobileNativeChatOwnedScrollView', () => ({
  MobileNativeChatOwnedScrollView: 'ScrollView'
}))
vi.mock('../bot-cards/mobile-native-chat-bot-cards', () => ({
  mobileNativeChatBotCard: () => null
}))
vi.mock('./MobileNativeChatUsageLimitStatus', () => ({ MobileNativeChatUsageLimitRow: 'Usage' }))
vi.mock('./MobileAntigravityVerificationAction', () => ({
  MobileAntigravityVerificationAction: 'Verification'
}))
vi.mock('./MobileNativeChatHostStatusRow', () => ({ MobileNativeChatHostStatusRow: 'HostStatus' }))
vi.mock('../MobileNativeChatAutomationResultRow', () => ({
  MobileNativeChatAutomationResultRow: 'AutomationResult'
}))
vi.mock('../../../../i18n/use-mobile-translation', () => ({
  useMobileTranslation:
    () => (key: string, fallback: string, options?: Record<string, unknown>) => {
      let found = language.catalog
      for (const part of key.split('.')) {
        found = typeof found === 'object' && found !== null ? Reflect.get(found, part) : undefined
      }
      // A key missing from the catalog stays English, as the app draws it.
      return String(found ?? fallback).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(options?.[name])
      )
    }
}))

const TURN = 'codex:turn-1'
function row(
  id: string,
  role: NativeChatMessage['role'],
  block: Partial<Extract<NativeChatMessage['blocks'][number], { type: 'text' }>> & { text: string }
): NativeChatMessage {
  return { id, role, source: 'transcript', timestamp: 1, blocks: [{ type: 'text', ...block }] }
}
const stop = (cause: AgentSessionKnotportStopCause = 'update') =>
  row('stop', 'system', {
    text: 'Host words that must not leak.',
    tone: 'error',
    presentation: AGENT_SESSION_KNOTPORT_STOP_PRESENTATION,
    knotportStop: { cause, turnItemId: TURN }
  })
const note = (text: string) => row('note', 'system', { text })
const LIVE = { resuming: false, working: false, askedTurnItemId: null, failedTurnItemId: null }
const CONTINUATION: NonNullable<MobileNativeChatNoticeView['continuation']> = {
  continueAvailable: true,
  offeredTurnItemId: null,
  continueNow: () => {},
  restart: LIVE
}

let renderer: ReactTestRenderer | null = null
afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
  language.catalog = null
})

/** The rows as the phone's list draws them: folded away ones draw nothing. */
function Transcript({ messages }: { messages: NativeChatMessage[] }) {
  const { resolveRow, listMessages } = useMobileNativeChatTurnDisclosure({
    messages,
    enabled: true,
    isWorking: false,
    scopeKey: 'chat'
  })
  return listMessages.map((message, index) => {
    const { foldedAway, restartResume } = resolveRow(index, message)
    if (foldedAway) {
      return null
    }
    return message.role === 'system' ? (
      <MobileNativeChatNoticeRow
        key={message.id}
        blocks={message.blocks}
        fontScale={1}
        cardId={message.id}
        timestamp={message.timestamp}
        restartResume={restartResume}
      />
    ) : (
      message.id
    )
  })
}

const viewWith = (view: Partial<MobileNativeChatNoticeView>) => ({
  hostName: 'Local Mac',
  continuation: CONTINUATION,
  ...view
})

function WithView({
  view,
  children
}: {
  view: MobileNativeChatNoticeView
  children: React.ReactNode
}) {
  return (
    <MobileNativeChatNoticeContext.Provider value={view}>
      {children}
    </MobileNativeChatNoticeContext.Provider>
  )
}

function draw(messages: NativeChatMessage[], view: Partial<MobileNativeChatNoticeView> = {}) {
  act(() => {
    renderer = create(
      <WithView view={viewWith(view)}>
        <Transcript messages={messages} />
      </WithView>
    )
  })
  return renderer!.root
}

function textOf(node: ReactTestInstance | string): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join('')
}
const isHost = (node: ReactTestInstance, name: string) => String(node.type) === name
const events = (root: ReactTestInstance) =>
  root.findAll(
    (node) => isHost(node, 'View') && String(node.props.testID).startsWith('restart-resume-')
  )
const buttons = (root: ReactTestInstance) => root.findAll((node) => isHost(node, 'Pressable'))

describe('MobileNativeChatRestartResumeRow', () => {
  it('draws one event for the stop, the instruction and the note', () => {
    const root = draw([
      row('ask', 'user', { text: 'Check the release' }),
      stop(),
      row('instruction', 'user', { text: AGENT_SESSION_RESTART_CONTINUATION_MESSAGE }),
      row('rest', 'assistant', { text: 'Picking up' }),
      note(AGENT_SESSION_RESTART_CONTINUATION_NOTE)
    ])
    expect(events(root)).toHaveLength(1)
    expect(events(root)[0]!.props.testID).toBe('restart-resume-resumed')
    const words = textOf(root)
    expect(words).toContain('Knotport updated on Local Mac · Resumed this reply automatically')
    expect(words).not.toContain('instruction')
    act(() => buttons(root)[0]!.props.onPress())
    expect(textOf(root)).toContain(AGENT_SESSION_RESTART_CONTINUATION_NOTE)
    expect(textOf(root)).toContain('2026-12-20 14:22:00')
  })

  it('offers Continue on a paused reply and Retry on a failed one', () => {
    const continueNow = vi.fn()
    const offered = { ...CONTINUATION, offeredTurnItemId: TURN, continueNow }
    const paused = draw([stop()], { continuation: offered })
    expect(textOf(paused)).toContain('Reply paused')
    expect(buttons(paused).map(textOf)).toEqual(['Continue'])
    act(() => buttons(paused)[0]!.props.onPress())
    act(() => renderer!.unmount())
    const failed = draw([stop(), note(AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE)], {
      continuation: offered
    })
    expect(textOf(failed)).toContain("Couldn't resume after Knotport updated")
    const retry = buttons(failed).find((button) => textOf(button) === 'Retry')!
    act(() => retry.props.onPress())
    expect(continueNow).toHaveBeenCalledTimes(2)
  })

  it('shows a Continue in flight as resuming, with no control', () => {
    const root = draw([stop()], {
      continuation: { ...CONTINUATION, restart: { ...LIVE, askedTurnItemId: TURN } }
    })
    expect(textOf(root)).toBe('Knotport restarted for an update · Resuming reply…')
    expect(buttons(root)).toHaveLength(0)
  })

  const outcomes = [
    { state: 'resuming', text: null },
    { state: 'paused', text: null },
    { state: 'resumed', text: AGENT_SESSION_RESTART_CONTINUATION_NOTE },
    { state: 'failed', text: AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE },
    { state: 'unconfirmed', text: AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE }
  ]
  it.each(
    AGENT_SESSION_KNOTPORT_STOP_CAUSES.flatMap((cause) =>
      outcomes.map((outcome) => ({ cause, ...outcome }))
    )
  )('leaks no English in Simplified Chinese: $cause, $state', ({ cause, state, text }) => {
    language.catalog = zh
    const root = draw([stop(cause), ...(text ? [note(text)] : [])], {
      hostName: null,
      continuation: {
        ...CONTINUATION,
        continueAvailable: false,
        restart: { ...LIVE, askedTurnItemId: state === 'resuming' ? TURN : null }
      }
    })
    expect(events(root)[0]!.props.testID).toBe(`restart-resume-${state}`)
    const toggle = buttons(root).find((button) => button.props.accessibilityState)
    if (toggle) {
      act(() => toggle.props.onPress())
    }
    const shown = [
      textOf(root),
      ...root
        .findAll((node) => typeof node.props.accessibilityLabel === 'string')
        .map((node) => String(node.props.accessibilityLabel))
    ].join(' ')
    expect(shown).toMatch(/[\u4e00-\u9fff]/)
    expect(shown.replace(/Knotport/g, '')).not.toMatch(/[A-Za-z]/)
  })
})
