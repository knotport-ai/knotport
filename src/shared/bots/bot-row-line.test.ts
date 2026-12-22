import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../agent-session/view/chat-pane-address'
import {
  botRowActivityAt,
  botRowLineText,
  selectBotRowLine,
  type BotRowLine,
  type BotRowLineReader
} from './bot-row-line'

type Translate = Parameters<typeof botRowLineText>[1]
type Row = { paneKey: string; status: string }

const CATALOGS = { desktop: 'src/renderer/src/i18n/locales', phone: 'mobile/src/i18n/locales' }

/** Reads the shipped catalog, never the call's fallback, so a missing key fails. */
function translateFrom(app: keyof typeof CATALOGS, locale: string): Translate {
  const catalog = JSON.parse(
    readFileSync(join(process.cwd(), CATALOGS[app], `${locale}.json`), 'utf8')
  )
  return (key, _fallback, values = {}) => {
    const words = key.split('.').reduce((node, part) => node?.[part], catalog)
    if (typeof words !== 'string') {
      throw new Error(`${app} ${locale} has no ${key}`)
    }
    return words.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]))
  }
}

const reader: BotRowLineReader<Row> = {
  paneKey: (row) => row.paneKey,
  subagent: () => false,
  live: () => false,
  needsYou: () => false,
  updatedAt: () => 100,
  status: (row) => row.status,
  at: () => 100
}

const waitTime = (): string => ''

function failedSideChat(title: string): BotRowLine {
  const paneKey = chatPaneKey('dm')
  const line = selectBotRowLine(
    {
      paused: false,
      rows: [{ paneKey, status: 'Failed' }],
      chatSessionId: 'home',
      links: [],
      chats: [{ paneKey, title }],
      waits: [],
      now: 200
    },
    reader
  )
  if (!line) {
    throw new Error('The side chat has no line')
  }
  return line
}

describe.each(['desktop', 'phone'] as const)(
  'a failed side chat named after a person (%s)',
  (app) => {
    const say = (locale: string): string =>
      botRowLineText(failedSideChat('Nora Lin'), translateFrom(app, locale), waitTime)

    it('says the status, then the chat, in English', () => {
      expect(say('en')).toBe('Failed · in Nora Lin')
    })

    it.each(['zh', 'zh-Hant'])('says the status, then the chat in Chinese words (%s)', (locale) => {
      expect(say(locale)).toMatch(/^Failed · \p{Script=Han}\P{L}Nora Lin\P{L}\p{Script=Han}+$/u)
    })
  }
)

describe('botRowActivityAt', () => {
  const t = translateFrom('desktop', 'en')

  it.each(['slack', 'discord', 'github', 'linear'] as const)(
    'keeps a %s thread place before the words',
    (source) => {
      expect(botRowActivityAt(t, { source, label: '#releases' }, 'Failed')).toBe(
        '#releases · Failed'
      )
    }
  )

  it('puts a stand-in label where the place goes', () => {
    expect(botRowActivityAt(t, { source: null, label: 'Nora Lin' }, 'Failed', '|')).toBe(
      'Failed · in |'
    )
    expect(botRowActivityAt(t, { source: 'slack', label: '#releases' }, 'Failed', '|')).toBe(
      '| · Failed'
    )
  })
})

it('names no place for Home Chat activity', () => {
  const line: BotRowLine = { kind: 'activity', place: null, text: 'Failed', at: null }
  expect(botRowLineText(line, translateFrom('desktop', 'en'), waitTime)).toBe('Failed')
})
