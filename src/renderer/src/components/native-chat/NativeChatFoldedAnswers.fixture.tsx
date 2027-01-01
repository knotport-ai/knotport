import { useEffect } from 'react'
import * as z from 'zod'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { BotRequestCardReading } from '../../../../shared/bots/bot-request-card'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'
import { NativeChatMessageList } from './NativeChatMessageList'
import type { NativeChatLiveSession } from './session/terminal/read/native-chat-live-session-contract'
import {
  NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
  nativeChatAppearanceStyle
} from './appearance/native-chat-appearance-style'
import {
  fixtureParam,
  fixtureTeammate,
  installFixtureTeammates
} from './native-chat-timeline-fixture-data'

const design = fixtureTeammate('design', 'Design')
/** Recent, as a request is reread for a day after it was sent. */
let clock = Date.now() - 600_000
const BOT = { name: 'Sprout', src: null, fallback: 'S' }

const row = (
  id: string,
  role: NativeChatMessage['role'],
  block: NativeChatBlock
): NativeChatMessage => ({
  id,
  role,
  timestamp: (clock += 1_000),
  source: 'transcript',
  blocks: [block]
})

const turns = (name: string, count: number): NativeChatMessage[] =>
  Array.from({ length: count }, (_, index) => [
    row(`${name}-ask-${index}`, 'user', { type: 'text', text: `${name} question ${index}` }),
    row(`${name}-reply-${index}`, 'assistant', {
      type: 'text',
      text: `Answer ${index} is one plain line.\n\nIt has a second paragraph.`
    })
  ]).flat()

const requests = (count: number): NativeChatMessage[] =>
  Array.from({ length: count }, (_, index) =>
    row(`request-${index}`, 'system', {
      type: 'text',
      text: `Asked Design ${index}`,
      tone: 'notice',
      botRequest: {
        toBotId: design.id,
        toBotName: design.name,
        purpose: 'question',
        subject: `Sample ${index}`,
        messageId: `request-mail-${index}`
      }
    })
  )

const answers = new Map<string, BotRequestCardReading>()
let answered = 0

function setup(): void {
  answers.clear()
  installFixtureTeammates([design], {
    'bots.request.outcome': (params) =>
      answers.get(fixtureParam(params, 'messageId')) ?? { outcome: null, answer: null, mailIds: [] }
  })
}

const Answer = z.object({ request: z.number(), text: z.string() })

/** A reply to one request, sent by the page as `fixture-answer`. */
function onAnswer(event: Event): void {
  const { request, text } = Answer.parse(event instanceof CustomEvent ? event.detail : null)
  answered += 1
  const id = `reply-${answered}`
  answers.set(`request-mail-${request}`, {
    outcome: 'answered',
    answer: text,
    answerId: id,
    mailIds: [id]
  })
  publishBots([{ ...design, chatSessionId: `chat-${answered}` }])
}

function Chat({ messages }: { messages: NativeChatMessage[] }): React.JSX.Element {
  useEffect(() => {
    window.addEventListener('fixture-answer', onAnswer)
    return () => window.removeEventListener('fixture-answer', onAnswer)
  }, [])
  const session: NativeChatLiveSession = {
    agent: 'helper',
    sessionId: 'folded-answers',
    status: 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied',
    messages
  }
  const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  return (
    <div
      data-native-chat-root=""
      className={`${NATIVE_CHAT_APPEARANCE_ROOT_CLASS} flex h-[480px] flex-col`}
      style={nativeChatAppearanceStyle({ theme })}
    >
      <NativeChatMessageList
        session={session}
        turnBot={BOT}
        isWorking={false}
        expandSignal={false}
      />
    </div>
  )
}

const chat = (messages: NativeChatMessage[]) =>
  defineFixture({ width: 640, setup, render: () => <Chat messages={messages} /> })

/** A hundred requests folded into one line at the chat's end. */
export const longRunAtEnd = chat([...turns('Earlier', 12), ...requests(100)])

/** Ten of them there, which open with room to spare. */
export const shortRunAtEnd = chat([...turns('Earlier', 12), ...requests(10)])

/** A hundred of them, with the chat going on below. */
export const longRunAbove = chat([...turns('Earlier', 12), ...requests(100), ...turns('Later', 12)])
