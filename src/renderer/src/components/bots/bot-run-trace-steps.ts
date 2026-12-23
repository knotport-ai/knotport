// What an owner's bot did so far in its current run, as short lines: its words, its tools, and the last
// lines a command printed. Earlier runs of the same session, and the prompt itself, stay out.
import {
  isTextBlock,
  isToolCallBlock,
  isToolResultBlock,
  type NativeChatBlock,
  type NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'
import type { NativeChatToolRowVerb } from '../../../../shared/native-chat/tools/native-chat-tool-line-label'
import { nativeChatToolLineView } from '../../../../shared/native-chat/tools/native-chat-tool-line-view'
import { pairNativeChatToolResults } from '../../../../shared/native-chat/tools/native-chat-tool-pairing'
import { stripAnsiEscapeSequences } from '../../../../shared/terminal/protocol/escape/ansi-escape-sequences'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'

/** The newest steps are the ones being watched; a long run keeps no more rows than these. */
const MAX_STEPS = 60
const OUTPUT_LINES = 4
const OUTPUT_LINE_CHARS = 160

export type BotRunTraceStep =
  | { kind: 'text'; key: string; text: string }
  | {
      kind: 'tool'
      key: string
      state: 'running' | 'done' | 'failed'
      verb: NativeChatToolRowVerb | null
      /** Names the tool where no verb describes it. */
      name: string
      target: string
      title: string
      output: string | null
    }

function lastLines(output: string): string | null {
  const lines = stripAnsiEscapeSequences(output)
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
  return (
    lines
      .slice(-OUTPUT_LINES)
      .map((line) =>
        line.length > OUTPUT_LINE_CHARS ? `${line.slice(0, OUTPUT_LINE_CHARS - 1)}…` : line
      )
      .join('\n') || null
  )
}

export function botRunTraceSteps(messages: readonly NativeChatMessage[]): BotRunTraceStep[] {
  const prompt = messages.findLastIndex(
    (message) => message.role === 'user' && message.blocks.some(isTextBlock)
  )
  const run = messages.slice(prompt + 1)
  const { resultByCall } = pairNativeChatToolResults(
    run.flatMap((message): NativeChatBlock[] => message.blocks)
  )
  const steps: BotRunTraceStep[] = []
  for (const message of run) {
    message.blocks.forEach((block, index) => {
      const key = `${message.id}:${index}`
      if (isTextBlock(block)) {
        const text = message.role === 'assistant' ? formatPlainTextPreview(block.text) : ''
        if (text) {
          steps.push({ kind: 'text', key, text })
        }
        return
      }
      if (!isToolCallBlock(block) || isToolResultBlock(block)) {
        return
      }
      const result = resultByCall.get(block)
      const { label, failed } = nativeChatToolLineView(block, result)
      steps.push({
        kind: 'tool',
        key,
        state: failed ? 'failed' : result || block.state !== 'running' ? 'done' : 'running',
        verb: label?.verb ?? null,
        name: block.name,
        target: label?.target ?? '',
        title: label?.title ?? '',
        output: result && (label?.command || failed) ? lastLines(result.output) : null
      })
    })
  }
  return steps.slice(-MAX_STEPS)
}
