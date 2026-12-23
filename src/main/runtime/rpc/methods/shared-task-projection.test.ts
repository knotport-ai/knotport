import { expect, it } from 'vitest'
import { setNeedsYouInProse } from '../../../bots/bot-items-prose-needs-you.test-fixture'
import { createHarness } from './shared-task-approvals.test-fixture'
import {
  BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION,
  listSharedTaskViews
} from './shared-task-approvals'

it('projects and answers a new prose question after a settled structured one', async () => {
  const h = createHarness()
  try {
    h.specialist.avatar = 'face:releasebot'
    const { item, questionEventId } = h.addSpecialistQuestion({ madeByCoordinator: true })
    h.addCoordinatorTask()
    const context = h.ownerContext()
    const read = async () => (await listSharedTaskViews(context.runtime))[0]
    const answer = (event: number) =>
      BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
        { itemUid: item.uid, event, line: 0, text: 'Keep it private' },
        context
      )
    expect((await read())?.origin.avatar).toBe(h.specialist.avatar)
    await answer(questionEventId)
    // Writes now need --ask; older hosts left prose questions that reads still understand.
    setNeedsYouInProse(h.store, item.uid, 'Publish the source archive?', {
      kind: 'bot',
      botId: h.specialist.id,
      chatId: h.specialist.chatSessionId!
    })
    const next = h.store.get(item.uid)!.questionEvent!
    expect((await read())?.question).toMatchObject({
      event: next,
      waiting: true,
      plainQuestion: true,
      lines: [{ question: 'Publish the source archive?', answered: false }]
    })
    await expect(answer(questionEventId)).rejects.toThrow(/no longer waiting/i)
    await answer(next)
    expect((await read())?.question).toMatchObject({
      event: next,
      waiting: false,
      lines: [{ answered: true, answerText: 'Keep it private' }]
    })
  } finally {
    h.cleanup()
  }
})

it('keeps the remaining structured lines actionable across a prose update', async () => {
  const h = createHarness()
  try {
    const { item, questionEventId } = h.addSpecialistQuestion({
      madeByCoordinator: true,
      multiLine: true
    })
    const context = h.ownerContext()
    await BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
      { itemUid: item.uid, event: questionEventId, line: 0, option: 0 },
      context
    )
    setNeedsYouInProse(h.store, item.uid, 'One decision left.', {
      kind: 'bot',
      botId: h.specialist.id,
      chatId: h.specialist.chatSessionId!
    })
    expect((await listSharedTaskViews(context.runtime))[0]?.question).toMatchObject({
      event: questionEventId,
      waiting: true,
      lines: [{ answered: true }, { answered: false }]
    })
  } finally {
    h.cleanup()
  }
})
