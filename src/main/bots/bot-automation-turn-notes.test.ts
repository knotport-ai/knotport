import { expect, it, onTestFinished, vi } from 'vitest'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { botMessageBody } from './bot-run-message-body'
import { createBotTurnContext } from './bot-turn-context'
import { HELD_BOT_RULES, TAKEN } from './bot-turn-rules.test-fixture'

vi.mock('./bot-active-work-read', () => ({
  readBotActiveWork: async () => ({
    needsYou: [{ number: 7, key: 'event-1', chatId: 'home', line: '#7 "Which release?"' }]
  })
}))

it.each(['plan', 'launchUpdate'] as const)(
  '%s keeps the Needs you note for the owner when an automation takes a turn',
  async (route) => {
    const db = new OrchestrationDb(':memory:')
    onTestFinished(() => db.close())
    db.recordBotConversationActsFor('home', { actsFor: [...OWNER_ACTS_FOR] })
    const runtime = new KnotportRuntimeService(null)
    runtime.setOrchestrationDb(db)
    const context = createBotTurnContext(
      { readText: async () => null, replaceText: async () => false, writeText: async () => false },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      runtime.botSessions.unansweredQuestionNote
    )
    context.launched('home', 'scout', 'scout', { soul: null, memory: null }, true, HELD_BOT_RULES)
    context.linkedSkillsLaunched('home', 'Updated project skills', false)
    const reply = botMessageBody('ship it')
    const first = await context[route]?.('home', reply)
    expect(first?.text).toContain('#7 "Which release?"')

    const run = botMessageBody('check', {
      automationRun: {
        runId: 'run-1',
        automation: {
          id: 'auto-1',
          name: 'Check',
          enabled: true,
          nextRunAt: 0,
          updatedAt: 0,
          dtstart: 0,
          rrule: 'FREQ=DAILY',
          workspaceId: 'scout'
        },
        trigger: 'scheduled',
        instructionsLength: 5
      }
    })
    const automated = await context[route]?.('home', run)
    expect(automated?.text).toContain('Updated project skills')
    expect(automated?.text).not.toContain('#7 "Which release?"')
    automated?.given(TAKEN)

    const owner = await context.plan('home', reply)
    expect(owner?.text).toContain('#7 "Which release?"')
    expect(owner?.text).not.toContain('Updated project skills')
  }
)
