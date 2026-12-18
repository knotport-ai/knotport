import { optionName } from './print-mode-headless-command'

const COMMANDS = new Set([
  'auth',
  'login',
  'logout',
  'model',
  'acp',
  'delete',
  'rename',
  'exit',
  'update'
])
const VALUE_FLAGS = new Set(['-C', '--model', '--effort', '--permission-mode', '--resume'])
const ONE_SHOT = new Set(['-p', '--list', '--export', '--acp', '-h', '--help', '-v', '--version'])

export function isDoubaoNonInteractiveCommand(tokens: readonly string[]): boolean {
  for (let index = 1; index < tokens.length; index++) {
    const token = tokens[index]
    if (token === '--') {
      break
    }
    const name = optionName(token)
    if (COMMANDS.has(token) || ONE_SHOT.has(name) || name.startsWith('--service-')) {
      return true
    }
    if (VALUE_FLAGS.has(name) && token === name && !tokens[index + 1]?.startsWith('-')) {
      index++
    }
  }
  return false
}
