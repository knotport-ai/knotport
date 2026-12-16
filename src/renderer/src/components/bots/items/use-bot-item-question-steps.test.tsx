// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import {
  botItemHeldAnswer,
  botItemHeldAnswersComment
} from '../../../../../shared/bots/bot-item-held-answers'
import { imageReferenceToken } from '../../../../../shared/native-chat/attachments/native-chat-image-reference'
import { botItemAskText, botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import {
  BOT_ITEM_LIMITS,
  type BotItem,
  type BotItemCommentSkill,
  type BotItemEvent
} from '../../../../../shared/bots/bot-items'
import type {
  BotItemPendingComment,
  BotItemPendingIntent
} from '../../../../../shared/bots/bot-item-pending-comments'
import { botItemRefusedReplyText } from '../../../../../shared/bots/bot-item-refused-reply'
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '../../native-chat/drafts/native-chat-composer-draft-store'
import { readNativeChatDraftCache } from '../../native-chat/drafts/native-chat-draft-views'
import { botItemCommentDraftScope } from './bot-item-comment-draft'
import { returnBotItemHeldAnswer } from './bot-item-held-answers'
import { useBotItemQuestionSteps } from './use-bot-item-question-steps'

afterEach(cleanup)

const NOW = 1_800_000_000_000
const HOSTS = 'Use these hostnames?'
const GO = 'Go ahead without a separate OK?'
const PLAN = 'Post the plan first?'
const ask = {
  questions: [HOSTS, GO, PLAN].map((prompt) => ({
    prompt,
    options: [{ label: 'Yes' }, { label: 'No' }]
  }))
}

// An item asking three questions, with its ask's comment as the host stores and reads it.
const asking: BotItemEvent = {
  id: 'e2',
  kind: 'commented',
  actor: { kind: 'bot', botId: 'agent', chatId: 'chat' },
  data: { text: botItemAskText(ask), ask },
  at: NOW
}
const item: BotItem = {
  uid: 'item-1',
  number: 1,
  owner: { botId: 'agent', name: null },
  title: 'Ship it',
  description: null,
  doneMeans: null,
  status: 'needs_you',
  chat: { id: 'chat', kind: 'home', title: null },
  madeBy: null,
  question: { eventId: 'e2', text: botItemAskText(ask) },
  closeNote: null,
  wait: null,
  links: [],
  version: 2,
  lastEventId: 'e3',
  othersLastEventId: 'e3',
  snoozedUntil: null,
  lastActivityAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  closedAt: null
}
const bot: Bot = {
  id: 'agent',
  name: 'Agent',
  hostId: 'local',
  folder: 'agent',
  folderWorkspaceId: 'fw-agent',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat',
  createdAt: NOW,
  updatedAt: NOW
}

const NO_PENDING: readonly BotItemPendingComment[] = []

// The item view's hook over `ask`, with every comment it posts to the host: each one wakes the agent.
function steps(uid: string, own = asking, shown = item) {
  const posted: {
    text: string
    paths: readonly string[]
    questionId?: string
    plain?: boolean
    skills?: readonly BotItemCommentSkill[]
    skipped?: readonly number[]
    intent?: BotItemPendingIntent
  }[] = []
  const send = (
    text: string,
    paths: readonly string[] = [],
    questionId?: string,
    plain?: boolean,
    skills?: readonly BotItemCommentSkill[],
    skipped?: readonly number[],
    intent?: BotItemPendingIntent
  ): void => {
    posted.push({ text, paths, questionId, plain, skills, skipped, intent })
  }
  // Its own item, so answers held on this device by another case don't carry over.
  const initialProps: {
    pending: readonly BotItemPendingComment[]
    events?: readonly BotItemEvent[]
  } = { pending: NO_PENDING }
  const hook = renderHook(
    ({ pending, events = [own] }) =>
      useBotItemQuestionSteps(bot, { ...shown, uid }, events, send, pending),
    { initialProps }
  )
  return { hook, posted }
}

it('addresses a partial reply by its original line before activity loads', () => {
  const question = botItemQuestionView(asking.id, asking.data, [2])
  const { hook, posted } = steps('before-read', asking, { ...item, question })
  hook.rerender({ pending: NO_PENDING, events: [] })
  act(() => {
    hook.result.current.fromBox('Yes', [], 'e2:2')
  })
  expect(posted).toMatchObject([
    {
      questionId: 'e2',
      text: `${PLAN} → Yes`,
      intent: { line: { index: 2 }, answers: [null, null, 'Yes'] }
    }
  ])
})

it.each([
  [0, 1, 2],
  [2, 0, 1],
  [1, 2, 0]
])('sends lines %i, %i, %i as soon as each is answered', (a, b, c) => {
  const { hook, posted } = steps(`order-${a}`)
  for (const [count, index] of [a, b, c].entries()) {
    act(() => {
      hook.result.current.steps!.pick(index, 'Yes')
    })
    expect(posted).toHaveLength(count + 1)
    expect(posted[count]).toMatchObject({
      text: `${ask.questions[index]!.prompt} → Yes`,
      questionId: 'e2',
      intent: { line: { index } }
    })
    expect(posted[count]!.skipped).toBeUndefined()
    expect(posted[count]!.intent!.answers.filter(Boolean)).toEqual(['Yes'])
  }
})

it('sends just the named composer line with its files and skills', () => {
  const { hook, posted } = steps('files')
  const skill = { name: 'review', path: '/skills/review/SKILL.md' }
  act(() => {
    hook.result.current.fromBox('[Image #1] /review', ['/tmp/a.png'], 'e2:2', [skill])
  })
  act(() => {
    hook.result.current.steps!.pick(0, 'No')
  })
  expect(posted).toHaveLength(2)
  expect(posted[0]).toMatchObject({
    paths: ['/tmp/a.png'],
    skills: [skill],
    intent: { line: { index: 2 } }
  })
  expect(posted[1]).toMatchObject({ paths: [], skills: [], intent: { line: { index: 0 } } })
})

it('validates length per answer and leaves an over-limit line open', () => {
  const { hook, posted } = steps('limits')
  act(() => {
    expect(hook.result.current.steps!.pick(0, 'a'.repeat(4100))).toBeNull()
    expect(hook.result.current.steps!.pick(1, 'b'.repeat(4100))).toBeNull()
    expect(hook.result.current.steps!.pick(2, 'c'.repeat(BOT_ITEM_LIMITS.text))).toEqual({
      kind: 'text',
      max: BOT_ITEM_LIMITS.text
    })
  })
  expect(posted).toHaveLength(2)
})

it('keeps plain comments independent of answers and open drafts', () => {
  const { hook, posted } = steps('plain')
  act(() => {
    hook.result.current.steps!.pick(0, 'Yes')
  })
  act(() => {
    hook.result.current.fromBox('unrelated', [], null)
  })
  expect(posted).toHaveLength(2)
  expect(posted[1]).toMatchObject({
    text: 'unrelated',
    plain: true,
    questionId: undefined,
    intent: undefined
  })
})

it('leaves siblings open during a slow send and ignores a second pick on its line', () => {
  const { hook, posted } = steps('slow')
  act(() => {
    hook.result.current.steps!.pick(1, 'Yes')
  })
  hook.rerender({
    pending: [{ intent: posted[0]!.intent, failed: false } as BotItemPendingComment]
  })
  expect(hook.result.current.steps!.lines).toEqual([0, 2])
  act(() => {
    hook.result.current.steps!.pick(1, 'No')
  })
  act(() => {
    hook.result.current.steps!.pick(2, 'Yes')
  })
  expect(posted.map((p) => p.intent?.line?.index)).toEqual([1, 2])
})

it('keeps a line named by its own Type your answer in an empty box', () => {
  const { hook } = steps('bind')
  expect(hook.result.current.waitingLine?.line).toBe(HOSTS)
  act(() => hook.result.current.steps!.bind(1))
  expect(hook.result.current.waitingLine?.line).toBe(GO)
})

it('binds a new draft to the displayed question after another client answers its old target', () => {
  const uid = 'draft-after-answer'
  const { hook, posted } = steps(uid)
  act(() => hook.result.current.steps!.bind(0))
  hook.rerender({
    pending: NO_PENDING,
    events: [
      asking,
      {
        id: 'e3',
        kind: 'commented',
        actor: { kind: 'owner' },
        data: { text: `${HOSTS} → Yes` },
        at: NOW
      }
    ]
  })
  expect(hook.result.current.waitingLine?.line).toBe(GO)
  const words = 'Wait for the dry run'
  act(() =>
    updateNativeChatComposerDraft(botItemCommentDraftScope(bot, uid), { text: words }, 'immediate')
  )
  act(() => hook.result.current.fromBox(words, [], hook.result.current.waitingLine?.id ?? null))
  expect(posted).toHaveLength(1)
  expect(posted[0]!.intent?.line?.index).toBe(1)
})

it('posts a typed answer to a single question at once, naming the question it answers', () => {
  const single = { questions: [ask.questions[0]!] }
  const own: BotItemEvent = { ...asking, data: { text: botItemAskText(single), ask: single } }
  const { hook, posted } = steps('single', own, {
    ...item,
    question: { eventId: 'e2', text: botItemAskText(single) }
  })
  expect(hook.result.current.steps).toBeNull()
  const line = hook.result.current.waitingLine!
  act(() => hook.result.current.fromBox('the internal ones', [], line.id))
  expect(posted.map(({ text }) => text)).toEqual(['the internal ones'])
  // The host refuses it if the agent asked anew meanwhile.
  expect(posted.map(({ questionId }) => questionId)).toEqual(['e2'])
})

it('puts unsent held answers back in the box with their images and skills, as one comment', () => {
  const scope = botItemCommentDraftScope(bot, 'recover')
  const skill = { name: 'review', path: '/skills/review/SKILL.md' }
  const held = [
    botItemHeldAnswer('[Image #1] first', ['/tmp/a.png']),
    botItemHeldAnswer('[Image #1] then /review', ['/tmp/b.png'], [skill])
  ]
  const shape = { body: '', decisions: [HOSTS, GO].map((question) => ({ question, replies: [] })) }
  const { text, paths, skills } = botItemHeldAnswersComment(shape, held)
  returnBotItemHeldAnswer(scope, { words: text, images: paths, skills })
  const box = readNativeChatComposerDraft(scope)
  // Each image's chip sits where its line named it, and the skill is a pill again.
  expect(box.images.map(({ path }) => path)).toEqual(['/tmp/a.png', '/tmp/b.png'])
  const [first, second] = box.images.map(({ id }) => imageReferenceToken(id))
  expect(box.text).toBe(`${HOSTS} → ${first} first\n${GO} → ${second} then /review`)
  expect(JSON.stringify(box.document)).toContain(skill.path)
})

it('says a held answer put back in the box is not saved while storage refuses it', () => {
  const answer = botItemHeldAnswer('[Image #1] first', ['/tmp/a.png'])
  expect(returnBotItemHeldAnswer(botItemCommentDraftScope(bot, 'restore-saved'), answer)).toBe(true)
  // A full localStorage: the draft lives in memory only, so its held copy must stay.
  const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  try {
    expect(returnBotItemHeldAnswer(botItemCommentDraftScope(bot, 'restore-refused'), answer)).toBe(
      false
    )
  } finally {
    setItem.mockRestore()
  }
})

it('gives back the words of a refused send that its held picks do not keep', () => {
  const scope = 'bot-item-answers:test:refused'
  const two = {
    body: '',
    decisions: [HOSTS, GO].map((question) => ({ question, replies: [] }))
  }
  updateNativeChatComposerDraft(scope, { text: `${HOSTS} → Yes` }, 'immediate')
  // Picks alone: they stay held on the card, and nothing goes back.
  expect(
    botItemRefusedReplyText(
      { askId: 'e2', shape: two, answers: ['Yes', null] },
      `${HOSTS} → Yes`,
      readNativeChatDraftCache(scope)
    )
  ).toBe('')
  // A line's words the held picks don't keep go back.
  expect(
    botItemRefusedReplyText(
      { askId: 'e2', shape: two, answers: ['Yes', 'see the shot'] },
      `${HOSTS} → Yes\n${GO} → see the shot`,
      readNativeChatDraftCache(scope)
    )
  ).toBe('see the shot')
  // Images alone give back no words.
  expect(
    botItemRefusedReplyText(
      { askId: 'e2', shape: two, answers: ['Yes', '[Image #1]'] },
      `${HOSTS} → Yes\n${GO} → [Image #1]`,
      readNativeChatDraftCache(scope)
    )
  ).toBe('')
})
