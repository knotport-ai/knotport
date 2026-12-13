import readline from 'node:readline'
import type { ConfigOptions } from '../config.js'

export type CommandContext = {
  json: boolean
  serverUrl?: string
  configOptions: ConfigOptions
  fetchImpl?: typeof fetch
  stdout: (line: string) => void
  stderr: (line: string) => void
  confirm: (prompt: string) => Promise<boolean>
  sleep: (ms: number) => Promise<void>
  isTTY: boolean
}

export function defaultConfirm(prompt: string): Promise<boolean> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr
    })
    rl.question(`${prompt} [y/N] `, (answer) => {
      rl.close()
      const normalized = answer.trim().toLowerCase()
      resolve(normalized === 'y' || normalized === 'yes')
    })
  })
}

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export function createDefaultContext(overrides: Partial<CommandContext> = {}): CommandContext {
  return {
    json: false,
    configOptions: {},
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
    confirm: defaultConfirm,
    sleep: defaultSleep,
    isTTY: Boolean(process.stdin.isTTY && process.stderr.isTTY),
    ...overrides
  }
}
