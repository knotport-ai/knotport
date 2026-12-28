import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  APP_ICON_OPTIONS,
  DEFAULT_APP_ICON_ID
} from '../../../../shared/app-lifecycle/identity/app-icon'
import { APP_ICON_ACCENTS } from '../../../../shared/app-lifecycle/identity/app-icon-accent'
import { contrastRatio, hexToRgb, mix, type Rgba } from '../../../../shared/color/rgba-contrast'
import { nativeChatAppearanceStyle } from '../../components/native-chat/appearance/native-chat-appearance-style'
import { neutralChatUserBubbleTokens } from './chat-bubble-tint'
import { applyPluginAppTheme } from './document-theme'

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const css = read('../../assets/main.css').replace(/\/\*[\s\S]*?\*\//g, '')
const SCHEMES = ['light', 'dark'] as const
type Scheme = (typeof SCHEMES)[number]
const THEMES = APP_ICON_OPTIONS.flatMap(({ id }) => SCHEMES.map((scheme) => [id, scheme] as const))
const SOURCE = {
  light: { background: '#ffffff', foreground: '#0a0a0a' },
  dark: { background: '#0a0a0a', foreground: '#f0f0f0' }
} as const

/** Every value main.css declares for a token, light block first. */
function valuesOf(name: string): string[] {
  return [...css.matchAll(new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;{}]+);`, 'g'))].map((match) =>
    match[1].replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()
  )
}

const percent = (name: string, scheme: Scheme): number =>
  Number.parseFloat(valuesOf(name)[scheme === 'light' ? 0 : 1])

/** A theme's own override of a mix, where main.css gives it one (Quiet). */
function mixOverride(id: string, scheme: Scheme, name: string): number | null {
  const root = scheme === 'light' ? ':root:not(.dark)' : ':root.dark'
  const chosen =
    id === DEFAULT_APP_ICON_ID
      ? `:is([data-app-icon='${id}'], :not([data-app-icon]))`
      : `[data-app-icon='${id}']`
  const start = css.indexOf(`\n${root}${chosen} {`)
  const rule = start === -1 ? '' : css.slice(start, css.indexOf('}', start))
  const value = new RegExp(`${name}:\\s*([\\d.]+)%`).exec(rule)?.[1]
  return value === undefined ? null : Number.parseFloat(value)
}

/** The chat colors main.css mixes for one built-in theme, from its own percentages. */
function palette(id: keyof typeof APP_ICON_ACCENTS, scheme: Scheme) {
  const p = (name: string): number => mixOverride(id, scheme, name) ?? percent(name, scheme)
  const foreground = hexToRgb(SOURCE[scheme].foreground)
  const canvas = mix(foreground, hexToRgb(SOURCE[scheme].background), p('--chat-canvas-mix'))
  const strong = mix(foreground, canvas, p('--chat-strong-mix'))
  const accent = hexToRgb(APP_ICON_ACCENTS[id][scheme].fill)
  const ink = hexToRgb(APP_ICON_ACCENTS[id][scheme].ink)
  const user = mix(
    accent,
    mix(foreground, canvas, p('--chat-user-base-mix')),
    p('--chat-user-tint-mix')
  )
  return {
    canvas,
    strong,
    accent,
    ink,
    user,
    body: mix(foreground, canvas, p('--chat-foreground-mix')),
    peer: mix(foreground, canvas, p('--chat-peer-mix')),
    muted: mix(foreground, canvas, p('--chat-bubble-muted-mix')),
    mentionInk: mix(ink, strong, p('--chat-mention-ink-mix')),
    userMentionInk: mix(ink, strong, p('--chat-user-mention-ink-mix')),
    userWash: mix(accent, user, p('--chat-user-mention-wash-mix')),
    composer: scheme === 'light' ? canvas : hexToRgb('#252528')
  }
}

const chroma = ([r, g, b]: Rgba): number => Math.max(r, g, b) - Math.min(r, g, b)

describe('chat bubble tint: the recipe in main.css', () => {
  it('mixes the outgoing bubble from the accent and keeps the incoming one neutral', () => {
    expect(valuesOf('--chat-accent')).toEqual([
      'var(--text-link, var(--app-icon-accent, var(--callout-note)))'
    ])
    expect(valuesOf('--chat-user-surface')).toEqual([
      'var(--chat-user-message, color-mix(in srgb, var(--chat-accent) var(--chat-user-tint-mix), color-mix(in srgb, var(--chat-source-foreground) var(--chat-user-base-mix), var(--chat-canvas))))'
    ])
    expect(valuesOf('--chat-peer-surface')[0]).not.toMatch(/accent|link|callout/)
  })

  it('keeps the tint a whisper: 10-14% in light, 5-9% in dark', () => {
    const [light, dark] = SCHEMES.map((scheme) => percent('--chat-user-tint-mix', scheme))
    expect(light).toBeGreaterThanOrEqual(10)
    expect(light).toBeLessThanOrEqual(14)
    expect(dark).toBeGreaterThanOrEqual(5)
    expect(dark).toBeLessThanOrEqual(9)
  })

  it('washes mentions and quotes in the accent, and swaps in the outgoing pair on that bubble', () => {
    expect(valuesOf('--chat-mention-surface')[0]).toBe(
      'color-mix(in srgb, var(--chat-accent) 14%, transparent)'
    )
    expect(valuesOf('--chat-quote-surface')).toEqual([
      'color-mix(in srgb, var(--chat-accent) 10%, transparent)'
    ])
    expect(valuesOf('--chat-quote-surface-hover')).toEqual([
      'color-mix(in srgb, var(--chat-accent) 16%, transparent)'
    ])
    const scope = /\n\.bg-chat-user-surface \{([^}]+)\}/.exec(css)?.[1] ?? ''
    expect(scope).toContain('--chat-mention-surface: var(--chat-user-mention-surface)')
    expect(scope).toContain('--chat-mention-ink: var(--chat-user-mention-ink)')
    expect(scope).toContain('--chat-read-receipt: var(--chat-user-mention-ink)')
    expect(scope).toContain('--chat-link: var(--chat-user-mention-ink)')
    expect(scope).toContain('--muted-foreground: var(--chat-bubble-muted)')
  })

  it('lights the focused composer with the accent: its rim in both schemes, a halo in light only', () => {
    const rim = valuesOf('--chat-composer-rim-focus')
    const [lightShadow, darkShadow] = valuesOf('--chat-composer-shadow-focus')
    expect(rim).toHaveLength(2)
    for (const value of [...rim, lightShadow]) {
      expect(value).toContain('var(--chat-accent)')
    }
    expect(darkShadow).not.toContain('var(--chat-accent)')
    for (const value of [...rim, lightShadow, darkShadow]) {
      expect(value).not.toMatch(/37, 99, 235|96, 165, 250/)
    }
  })
})

describe('chat bubble tint: every built-in theme', () => {
  it.each(THEMES)('%s (%s) tells the outgoing bubble from the neutral incoming one', (id, s) => {
    const { user, peer } = palette(id, s)
    expect(chroma(peer)).toBeLessThan(1)
    if (id === 'quiet') {
      // Monochrome: the bubble is told apart by its grey step alone.
      expect(chroma(user)).toBeLessThanOrEqual(1)
      expect(contrastRatio(user, peer)).toBeGreaterThan(1.03)
      return
    }
    expect(chroma(user)).toBeGreaterThanOrEqual(s === 'light' ? 8 : 6)
  })

  it.each(THEMES)('%s (%s) keeps bubble text at 4.5:1', (id, s) => {
    const c = palette(id, s)
    const pairs: [string, Rgba, Rgba][] = [
      ['own text', c.strong, c.user],
      ['peer text', c.body, c.peer],
      ['own link', c.userMentionInk, c.user],
      ['own mention', c.userMentionInk, c.userWash],
      ['peer mention', c.mentionInk, mix(c.accent, c.peer, 14)],
      ['composer mention', c.mentionInk, mix(c.accent, c.composer, 14)],
      ...[c.user, c.peer].flatMap((bubble): [string, Rgba, Rgba][] => [
        ['quiet text', c.muted, bubble],
        ['quote excerpt', c.muted, mix(c.accent, bubble, 10)],
        ['hovered quote excerpt', c.muted, mix(c.accent, bubble, 16)]
      ]),
      ['own quote name', c.userMentionInk, mix(c.accent, c.user, 16)],
      ['peer quote name', c.mentionInk, mix(c.accent, c.peer, 10)]
    ]
    for (const [name, text, surface] of pairs) {
      expect(contrastRatio(text, surface), name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(THEMES)('%s (%s) keeps the read double-check at 4.5:1 in the accent', (id, s) => {
    expect(valuesOf('--chat-read-receipt')).toEqual([
      'var(--chat-mention-ink)',
      'var(--chat-user-mention-ink)'
    ])
    expect(read('../../components/people/ContactChatMessageMeta.tsx')).toContain(
      'size-3.5 shrink-0 text-chat-read-receipt'
    )
    const { mentionInk, userMentionInk, user, canvas } = palette(id, s)
    // It sits on the canvas under an image or file, and otherwise in the person's own bubble.
    for (const [check, surface] of [
      [mentionInk, canvas],
      [userMentionInk, user]
    ] as const) {
      expect(contrastRatio(check, surface)).toBeGreaterThanOrEqual(4.5)
      if (id === 'quiet') {
        expect(chroma(check)).toBeLessThanOrEqual(3)
      } else {
        expect(chroma(check)).toBeGreaterThanOrEqual(30)
      }
    }
  })

  it.each(THEMES)('%s (%s) keeps the quote bar, waveform and play button at 3:1', (id, s) => {
    const { ink, accent, user, peer, canvas } = palette(id, s)
    for (const bubble of [user, peer]) {
      expect(contrastRatio(ink, bubble)).toBeGreaterThanOrEqual(3)
      expect(contrastRatio(accent, bubble)).toBeGreaterThanOrEqual(3)
    }
    expect(contrastRatio(accent, canvas)).toBeGreaterThanOrEqual(3)
  })
})

describe('chat bubble tint: custom palettes', () => {
  it('turns the tint off where the contrast check judged the neutral bubble', () => {
    for (const scheme of SCHEMES) {
      const tokens = neutralChatUserBubbleTokens(scheme)
      expect(tokens['--chat-user-tint-mix']).toBe('0%')
      expect(tokens['--chat-user-base-mix']).toBe(`${percent('--chat-user-mix', scheme)}%`)
    }
  })

  it('does so for a custom app theme and clears it with the theme', () => {
    const painted = new Map<string, string>()
    const root = {
      style: {
        setProperty: (name: string, value: string | null) => void painted.set(name, value ?? ''),
        removeProperty: (name: string) => {
          painted.delete(name)
          return ''
        }
      }
    }
    const options = { root, storage: null, probe: () => null, builtIns: () => ({}) }
    applyPluginAppTheme({ id: 't', revision: '1', base: 'dark', tokens: {} }, options)
    expect(painted.get('--chat-user-tint-mix')).toBe('0%')
    applyPluginAppTheme(null, options)
    expect(painted.has('--chat-user-tint-mix')).toBe(false)
  })

  it('does so for a chat in the terminal palette only', () => {
    const matching = nativeChatAppearanceStyle({
      theme: 'dark',
      nativeChatAppearance: { matchTerminalInterface: true }
    })
    expect(matching['--chat-user-tint-mix']).toBe('0%')
    expect(nativeChatAppearanceStyle({ theme: 'dark' })['--chat-user-tint-mix']).toBeUndefined()
  })
})

describe('chat accents: no fixed blue or green on chat surfaces', () => {
  it.each([
    'people/ContactChatMessageRow.tsx',
    'people/ContactChatMessageMeta.tsx',
    'people/DirectChatBotMentionBar.tsx',
    'people/composer/MentionHighlightTextarea.tsx',
    'people/private-mode/PrivateHumanMessageBubble.tsx',
    'people/private-mode/PrivateBotMessageRow.tsx',
    'conversations/message-actions/ConversationQuotePreviewBar.tsx',
    'conversations/message-actions/MessageDiscussionLink.tsx',
    'conversations/message-actions/message-highlight-style.ts',
    'forward-message/ForwardedMessageCard.tsx',
    'native-chat/files/ChatAttachmentTypeIcon.tsx',
    'native-chat/messages/rows/NativeChatUserBubble.tsx',
    'native-chat/composer/reply/NativeChatReplyQuoteChip.tsx',
    'voice/VoiceMessageBubble.tsx',
    'voice/VoiceWaveform.tsx',
    'voice/voice-recording-rail.css'
  ])('%s takes its accents from the theme', (path) => {
    expect(read(`../../components/${path}`)).not.toMatch(
      /callout-note|#[0-9a-f]{6}\b|\b(?:blue|sky|indigo|green|emerald|teal)-\d{3}/i
    )
  })
})
