import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { MobileDictationFailureNote } from './MobileDictationLiveControls'

vi.mock('expo-localization', () => ({
  getLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }]
}))
vi.mock('../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../platform/accessibility/use-reduced-motion', () => ({
  useReducedMotionEnabled: () => true
}))
vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(true),
    addEventListener: () => ({ remove() {} })
  },
  ActivityIndicator: 'ActivityIndicator',
  Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
  Pressable: 'Pressable',
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'Text',
  View: 'View'
}))
vi.mock('./MobileDictationGrapeDots', () => ({ MobileDictationGrapeDots: () => null }))
vi.mock('lucide-react-native', () => ({
  CircleAlert: 'CircleAlert',
  Laptop: 'Laptop',
  Mic: 'Mic',
  RotateCcw: 'RotateCcw',
  Smartphone: 'Smartphone',
  Square: 'Square',
  X: 'X'
}))

let tree: ReactTestRenderer | null = null

afterEach(() => {
  if (tree) {
    const mounted = tree
    act(() => mounted.unmount())
    tree = null
  }
})

function texts(compact: boolean) {
  const reason = 'Verbindung zu langsam, Aufnahme auf dem Telefon behalten'
  act(() => {
    tree = create(createElement(MobileDictationFailureNote, { reason, compact }))
  })
  if (!tree) {
    throw new Error('Not rendered')
  }
  return tree.root.findAll((node) => String(node.type) === 'Text')
}

// A long reason (German, a narrow phone) must wrap, never stop at one line with its end cut off.
it('chat shows the whole failure reason and "Recording kept", wrapping as needed', () => {
  const lines = texts(false)
  expect(lines.map((line) => line.props.children)).toEqual([
    'Verbindung zu langsam, Aufnahme auf dem Telefon behalten',
    'Recording kept'
  ])
  for (const line of lines) {
    expect(line.props.numberOfLines).toBeUndefined()
  }
})

it('the terminal cover, which cannot grow, gives the reason two lines', () => {
  const [line] = texts(true)
  expect(line?.props.children).toBe(
    'Verbindung zu langsam, Aufnahme auf dem Telefon behalten · Recording kept'
  )
  expect(line?.props.numberOfLines).toBe(2)
})

it('a screen reader hears the whole failure either way', () => {
  texts(true)
  const row = tree?.root.find(
    (node) => String(node.type) === 'View' && node.props.accessible === true
  )
  expect(row?.props.accessibilityLabel).toBe(
    'Verbindung zu langsam, Aufnahme auf dem Telefon behalten. Recording kept.'
  )
})
