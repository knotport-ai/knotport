import { createElement, type ReactNode } from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Suggestion } from '../../../src/shared/bots/bot-look-around'
import { MobileBotUpNext, type UpNextActions } from './MobileBotUpNext'

// Work begins on the Start button alone, which says to a screen reader too what it starts and which bot does.
vi.mock('react-native', async () => {
  const { createElement } = await import('react')
  return {
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
    Pressable: ({ children, ...props }: { children?: unknown }) =>
      createElement(
        'Pressable',
        props,
        typeof children === 'function' ? children({ pressed: false }) : children
      ),
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
    Text: 'Text',
    View: 'View'
  }
})
vi.mock('lucide-react-native', () => ({ ArrowUpRight: 'ArrowUpRight', X: 'X' }))
vi.mock('../theme/themed-styles', () => ({
  themedStyleSheet: () => ({}),
  useThemedStyles: () => ({})
}))
vi.mock('../theme/use-mobile-color-scheme', () => ({ useMobileColors: () => ({}) }))
vi.mock('../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replaceAll(/\{\{(\w+)\}\}/g, (_all, name: string) => String(values?.[name])),
  useMobileUiLocale: () => 'en'
}))
vi.mock('../platform/haptics/haptics', () => ({ triggerMediumImpact: vi.fn() }))
vi.mock('../platform/external-links/external-link', () => ({ openExternalLink: vi.fn() }))
vi.mock('../settings/settings-screen-frame', () => ({ SettingsNote: 'SettingsNote' }))
vi.mock('./MobileConnectorSourceIcon', () => ({ MobileConnectorSourceIcon: 'SourceIcon' }))
vi.mock('./host-bot-store', () => ({
  useHostBotsEntry: (key: string) =>
    key === 'mac' ? { bots: [{ id: 'docs', name: 'Docs' }] } : null
}))
vi.mock('../components/list/SwipeRowActions', () => ({
  SwipeRowActions: ({
    children
  }: {
    children: (
      press: (run: () => void) => () => void,
      drag: (run: () => void) => () => void
    ) => ReactNode
  }) =>
    children(
      (run) => run,
      (run) => run
    )
}))
vi.mock('../components/list/ListGroup', async () => {
  const { createElement } = await import('react')
  return {
    LIST_LEADING_INSET: 0,
    ListGroup: 'ListGroup',
    SectionHeader: 'SectionHeader',
    ListRow: ({ detail, accessory, ...props }: { detail?: ReactNode; accessory?: ReactNode }) =>
      createElement('ListRow', props, detail, accessory)
  }
})

const own: Suggestion = {
  id: 's-1',
  title: 'Fix the dead link',
  why: 'It is on the front page.',
  ask: 'Do it.',
  link: 'https://github.com/acme/site/pull/4',
  createdAt: 1
}
const handed: Suggestion = {
  id: 's-2',
  title: 'Write the guide',
  why: 'Nobody has yet.',
  ask: 'Do it.',
  assigneeBotId: 'docs',
  createdAt: 1
}

let mounted: ReactTestRenderer
const start = vi.fn()
const dismiss = vi.fn()
const show = (items: Suggestion[], over: Partial<UpNextActions> = {}): ReactTestInstance => {
  act(() => {
    mounted = create(
      createElement(MobileBotUpNext, {
        bot: { id: 'chief', name: 'Chief' },
        hostKey: 'mac',
        upNext: { state: { running: false, seenAt: 1 }, items },
        actions: { start, dismiss, busy: false, ...over }
      })
    )
  })
  return mounted.root
}
const starts = (root: ReactTestInstance): ReactTestInstance[] =>
  root.findAll(
    ({ type, props }) => String(type) === 'Pressable' && props.accessibilityRole === 'button'
  )
const texts = (root: ReactTestInstance): string[] =>
  root.findAll(({ type }) => String(type) === 'Text').map(({ props }) => String(props.children))

beforeEach(() => vi.clearAllMocks())
afterEach(() => act(() => mounted.unmount()))

it('names the bot that starts on each, on its button and where it is another beside it', () => {
  const root = show([own, handed])
  expect(starts(root).map(({ props }) => props.accessibilityLabel)).toEqual([
    'Start, Fix the dead link, Chief starts on it',
    'Start, Write the guide, Docs starts on it'
  ])
  expect(texts(root).filter((text) => text.endsWith('starts on it'))).toEqual(['Docs starts on it'])
})

it('says what it asks for above the button that sends it, unless its title did', () => {
  const root = show([own, { ...handed, ask: handed.title }])
  expect(texts(root).filter((text) => text.startsWith('Will do: '))).toEqual(['Will do: Do it.'])
})

it('starts one only by that button, as it is shown', () => {
  const root = show([own, handed])
  for (const { props } of root.findAll(({ type }) => String(type) === 'ListRow')) {
    expect(props.onPress).toBeUndefined()
  }
  act(() => starts(root)[1]!.props.onPress())
  expect(start).toHaveBeenCalledExactlyOnceWith(handed)
})

it('says that a bot is gone rather than name its own', () => {
  const root = show([{ ...handed, assigneeBotId: 'gone' }])
  expect(starts(root)[0]!.props.accessibilityLabel).toBe(
    'Start, Write the guide, Deleted bot starts on it'
  )
})

it.each([
  ['one is on its way', { starting: 's-1', busy: true }],
  ['its computer is away', { busy: true }],
  ['no chat shows', { start: null }]
])('starts nothing while %s', (_what, over) => {
  const [button] = starts(show([own], over))
  expect(button!.props).toMatchObject({ disabled: true })
  expect(button!.props.accessibilityState).toEqual({ disabled: true, busy: 'starting' in over })
})

it('leaves a screen reader the swipe and the link', () => {
  const [button] = starts(show([own]))
  expect(button!.props.accessibilityActions.map(({ name }: { name: string }) => name)).toEqual([
    'dismiss',
    'openSource'
  ])
  act(() => button!.props.onAccessibilityAction({ nativeEvent: { actionName: 'dismiss' } }))
  expect(dismiss).toHaveBeenCalledExactlyOnceWith('s-1')
  expect(start).not.toHaveBeenCalled()
})
