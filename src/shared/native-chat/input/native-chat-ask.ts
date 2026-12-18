import { nativeChatAskScanOrder } from './questions/native-chat-ask-order'
import type { AskPrompt, AskQuestion } from './questions/native-chat-ask-types'
import { isInterruptedStatusMessage, type NativeChatMessage } from '../native-chat-types'
import {
  isDeliveredNativeChatUserMessage,
  isPendingNativeChatUserMessage,
  pendingQueuedAnswerText,
  quotedByQueuedAnswer
} from './questions/native-chat-ask-answer'
import {
  QUESTION_TOOL_PARSERS,
  parseToolInput,
  parseAskFromToolInput
} from './native-chat-question-parsing'
export {
  askOptionsHavePreview,
  parseAskFromStatus,
  parseAskFromToolInput
} from './native-chat-question-parsing'

/** Newest question lacking its FIFO result; share live registered-parser/canonical-shape fallback so reconnects cannot drop visible asks. */
export function extractPendingAsk(messages: readonly NativeChatMessage[]): AskPrompt | null {
  const scan = scanPendingAsks(messages)
  return scan.blocking ?? aggregateAsyncQuestions(scan.contributors)
}

/** A structured chat's pending question from its messages: blocking ones arrive as journal
 *  prompts, so only those answered by an ordinary message are left to read here. */
export function extractPendingMessageReplyAsk(
  messages: readonly NativeChatMessage[]
): AskPrompt | null {
  return aggregateAsyncQuestions(scanPendingAsks(messages).contributors)
}

export type AsyncQuestionContributor = {
  sourceRowId: string
  /** Parsed async-call slot before dedupe, independent of unrelated blocks and question text. */
  callSlot: number
  timestamp: number | null
  questions: AskQuestion[]
  responseMode: 'message'
}

export type AsyncQuestionSourceScope =
  | { kind: 'journal'; agent: string | null; sessionId: string | null; epoch: string | null }
  | {
      kind: 'transcript'
      agent: string | null
      sessionId: string | null
      transcriptPath: string | null
    }

/** Shared source fields only; host/view routing still owns each local dismissal cache. */
export function asyncQuestionSourceScope(source: AsyncQuestionSourceScope): string {
  return source.kind === 'journal'
    ? JSON.stringify(['journal', source.agent, source.sessionId, source.epoch])
    : JSON.stringify(['transcript', source.agent, source.sessionId, source.transcriptPath])
}

// Canonical rows survive provider renumbering; definition edits do not create a new occurrence.
export function asyncQuestionOccurrenceId(
  sourceScope: string,
  contributor: AsyncQuestionContributor
): string {
  return JSON.stringify([
    'async-question',
    sourceScope,
    contributor.sourceRowId,
    contributor.callSlot
  ])
}

/** The newest row a shown async prompt draws from: Skip saves through it, never past what it showed. */
export function newestShownAsyncQuestionRow(
  contributors: readonly AsyncQuestionContributor[],
  sourceScope: string,
  prompt: AskPrompt | null
): string | undefined {
  const shown = new Set(prompt?.occurrenceIds)
  return contributors.findLast((contributor) =>
    shown.has(asyncQuestionOccurrenceId(sourceScope, contributor))
  )?.sourceRowId
}

/** Queued texts hide questions an answer waiting in the queue already quotes; deleting that card brings them back. */
export function aggregateAsyncQuestions(
  contributors: readonly AsyncQuestionContributor[],
  sourceScope?: string,
  hiddenIds?: ReadonlySet<string>,
  queuedTexts: readonly string[] = []
): AskPrompt | null {
  const questions: AskQuestion[] = []
  const occurrenceIds: string[] = []
  for (const contributor of contributors) {
    const id =
      sourceScope === undefined ? undefined : asyncQuestionOccurrenceId(sourceScope, contributor)
    if (id !== undefined && hiddenIds?.has(id)) {
      continue
    }
    if (contributor.questions.some((question) => quotedByQueuedAnswer(question, queuedTexts))) {
      continue
    }
    if (id !== undefined) {
      occurrenceIds.push(id)
    }
    for (const question of contributor.questions) {
      questions.push(question)
    }
  }
  return questions.length > 0
    ? { questions, replyAsMessage: true, ...(sourceScope === undefined ? {} : { occurrenceIds }) }
    : null
}

export type PendingAskScan = {
  blocking: AskPrompt | null
  contributors: AsyncQuestionContributor[]
  answerPending?: true
}

export function scanPendingAsks(messages: readonly NativeChatMessage[]): PendingAskScan {
  const scanner = createPendingAskScanner()
  for (const message of nativeChatAskScanOrder(messages)) {
    scanner.append(message)
  }
  return scanner.current()
}

/** One source pass; current borrows the pending array without copying definitions on every append. */
export function createPendingAskScanner(): {
  append: (message: NativeChatMessage) => readonly AsyncQuestionContributor[]
  current: () => PendingAskScan
  interrupt: () => void
} {
  let pending: AskPrompt | null = null
  // Two counters track pending’s FIFO depth without retaining a queue entry per call.
  let outstanding = 0
  let pendingDepth = -1
  // Async questions await the person's message, not an orchestration notice from another agent.
  let contributors: AsyncQuestionContributor[] = []
  let answerPending = false
  const asyncSlots = new Map<string, number>()
  const asyncCallIds = new Set<string>()
  const resetBlocking = (): void => {
    outstanding = 0
    pendingDepth = -1
    pending = null
  }
  const interrupt = (): void => {
    resetBlocking()
    contributors = []
    answerPending = false
    asyncCallIds.clear()
  }
  const append = (message: NativeChatMessage): readonly AsyncQuestionContributor[] => {
    const accepted: AsyncQuestionContributor[] = []
    // Delivered human turns/interrupts abandon the uncorrelated FIFO, or orphan calls strand later asks (#11761).
    if (isDeliveredNativeChatUserMessage(message) || isInterruptedStatusMessage(message)) {
      interrupt()
    }
    const answer = pendingQueuedAnswerText(message)
    if (answer) {
      const texts = [answer]
      contributors = contributors.filter(
        (row) => !row.questions.some((question) => quotedByQueuedAnswer(question, texts))
      )
    } else if (!message.steers && isPendingNativeChatUserMessage(message)) {
      answerPending = contributors.length > 0
    }
    for (const block of message.blocks) {
      if (block.type === 'tool-call') {
        const parsed = QUESTION_TOOL_PARSERS.has(block.name)
          ? parseAskFromToolInput(block.name, block.input)
          : parseToolInput(block.name, block.input)
        if (parsed?.replyAsMessage) {
          // A duplicate outside the loaded window must not renumber this row's surviving siblings.
          const callSlot = asyncSlots.get(message.id) ?? 0
          asyncSlots.set(message.id, callSlot + 1)
          if (block.callId === undefined || !asyncCallIds.has(block.callId)) {
            const contributor: AsyncQuestionContributor = {
              sourceRowId: message.id,
              callSlot,
              timestamp: message.timestamp,
              questions: parsed.questions,
              responseMode: 'message'
            }
            contributors.push(contributor)
            answerPending = false
            accepted.push(contributor)
          }
          if (block.callId !== undefined) {
            asyncCallIds.add(block.callId)
          }
        } else if (parsed) {
          pending = parsed
          pendingDepth = outstanding
        }
        outstanding += 1
      } else if (block.type === 'tool-result' && outstanding > 0) {
        outstanding -= 1
        if (pendingDepth === 0) {
          pending = null
          pendingDepth = -1
        } else if (pendingDepth > 0) {
          pendingDepth -= 1
        }
      }
    }
    return accepted
  }
  return {
    append,
    interrupt,
    current: () => ({ blocking: pending, contributors, answerPending: answerPending || undefined })
  }
}

/** Prefers live status and consults transcript history only after its read settles. */
export function resolveNativeChatAsk(args: {
  liveAsk: AskPrompt | null
  messages: readonly NativeChatMessage[]
  transcriptSettled: boolean
  transcriptAsk?: AskPrompt | null
}): AskPrompt | null {
  return (
    args.liveAsk ??
    (args.transcriptSettled
      ? args.transcriptAsk === undefined
        ? extractPendingAsk(args.messages)
        : args.transcriptAsk
      : null)
  )
}
