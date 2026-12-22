// The envoy asked for one of the owner's other bots: the host asks it, records it, and hands back a note.
import type { DiscussionDirective } from './discussion-directive'
import type { DiscussionRun } from './discussion-ports'
import type { TurnLedger } from './discussion-turn-ledger'
import { consultationPrompt, DISCUSSION_HOST_NOTES } from './discussion-turn-prompt'

/** Answers with what the envoy is told next. */
export async function runConsultStep(
  run: DiscussionRun,
  ledger: TurnLedger,
  directive: Extract<DiscussionDirective, { kind: 'consult' }>
): Promise<string> {
  const specialist = run.port
    .specialists(run.claimed.bot_id)
    .find(({ name }) => name === directive.to)
  const base = {
    kind: 'consult' as const,
    turnIndex: run.discussion.turn_index,
    question: directive.question
  }
  if (!specialist) {
    await ledger.add({
      ...base,
      specialistBotId: null,
      specialistName: directive.to,
      outcome: 'no_specialist',
      answer: '',
      deniedPrompts: 0
    })
    return DISCUSSION_HOST_NOTES.noSpecialist
  }
  run.heartbeat.pushLabel('Consulting a local bot')
  const result = await run.port.consult({
    specialistBotId: specialist.id,
    question: directive.question,
    signal: run.active.controller.signal
  })
  const answer = result.outcome === 'answered' ? result.answer : ''
  await ledger.add({
    ...base,
    specialistBotId: specialist.id,
    specialistName: specialist.name,
    outcome: result.outcome,
    answer,
    deniedPrompts: result.deniedPrompts
  })
  await noteOnItem(
    run,
    [
      `Consulted ${specialist.name} privately.`,
      '',
      `Question: ${directive.question}`,
      result.outcome === 'answered'
        ? `Answer: ${answer.length} characters, kept on this computer.`
        : 'It did not answer.',
      ...(result.deniedPrompts > 0 ? [`Permission requests denied: ${result.deniedPrompts}.`] : [])
    ].join('\n')
  )
  return result.outcome === 'answered'
    ? consultationPrompt(specialist.name, answer)
    : DISCUSSION_HOST_NOTES.noAnswer
}

/** The owner's own record of the discussion, on its Bot Item. Best effort: the ledger is what decides. */
async function noteOnItem(run: DiscussionRun, text: string): Promise<void> {
  const itemUid = await run.ensureRunItem()
  if (run.projector && itemUid) {
    await run.projector
      .note({ itemUid, botId: run.claimed.bot_id, sessionId: run.sessionId, text })
      .catch((error: unknown) => run.deps.onError?.(error))
  }
}
