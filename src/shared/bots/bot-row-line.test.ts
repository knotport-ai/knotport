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

// Both apps' rows: the line's words and its time come from its newest chat, whichever list order it has.
describe('a quiet bot’s line', () => {
  type TimedRow = Row & { updatedAt: number; at: number; state?: 'working' | 'waiting' }
  const timed: BotRowLineReader<TimedRow> = {
    ...reader,
    live: (row) => row.state !== undefined,
    needsYou: (row) => row.state === 'waiting',
    updatedAt: (row) => row.updatedAt,
    at: (row) => row.at
  }
  const home = { paneKey: chatPaneKey('home'), status: 'Merged the notes', updatedAt: 900, at: 890 }
  const dev = { paneKey: chatPaneKey('dev'), status: 'Pinned dev status', updatedAt: 100, at: 90 }
  const notes = {
    paneKey: chatPaneKey('notes'),
    status: 'Filed the notes',
    updatedAt: 950,
    at: 940
  }
  const lineOf = (rows: TimedRow[]) =>
    selectBotRowLine(
      {
        paused: false,
        rows,
        chatSessionId: 'home',
        links: [],
        chats: [
          { paneKey: dev.paneKey, title: 'dev' },
          { paneKey: notes.paneKey, title: 'Notes' }
        ],
        waits: [],
        now: 1_000
      },
      timed
    )

  it('says its newest chat’s words with that chat’s time', () => {
    expect(lineOf([dev, home])).toEqual({
      kind: 'activity',
      place: null,
      text: home.status,
      at: home.at
    })
    expect(lineOf([dev, notes, home])).toEqual({
      kind: 'activity',
      place: { source: null, label: 'Notes' },
      text: notes.status,
      at: notes.at
    })
  })

  it('still says an older chat that asks or works first', () => {
    expect(lineOf([{ ...dev, state: 'waiting' }, notes, home])).toMatchObject({
      text: dev.status,
      at: dev.at
    })
    expect(lineOf([dev, { ...home, updatedAt: 50, state: 'working' }, notes])).toMatchObject({
      place: null,
      text: home.status
    })
  })
})
