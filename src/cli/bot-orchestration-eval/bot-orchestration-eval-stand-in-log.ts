// What the stand-in `knotport` logged during one turn.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { evalFolder } from '../bot-automation-eval/bot-automation-eval-host'
import type { EvalRecordedWrite } from './bot-orchestration-eval-conversation'

export type EvalCliExit = {
  argv: string[]
  exitCode: number
  outputBytes: number
  errorCode?: string
}

export type StandInLogEntry = {
  kind: string
  argv?: string[]
  tool?: string
  exitCode?: number
  outputBytes?: number
  errorCode?: string
} & Partial<EvalRecordedWrite>

export async function readStandInLog(home: string): Promise<StandInLogEntry[]> {
  const text = await readFile(join(evalFolder(home), 'log.jsonl'), 'utf8')
  return text
    .split('\n')
    .filter(Boolean)
    .map((line): StandInLogEntry => JSON.parse(line))
}

export function cliExitsOf(log: readonly StandInLogEntry[]): EvalCliExit[] {
  return log.flatMap((entry) =>
    entry.kind === 'exit' && entry.argv && typeof entry.exitCode === 'number'
      ? [
          {
            argv: entry.argv,
            exitCode: entry.exitCode,
            outputBytes: typeof entry.outputBytes === 'number' ? entry.outputBytes : 0,
            ...(typeof entry.errorCode === 'string' ? { errorCode: entry.errorCode } : {})
          }
        ]
      : []
  )
}
