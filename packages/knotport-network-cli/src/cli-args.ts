export type ParsedArgs = {
  positionals: string[]
  flags: Record<string, string | boolean>
}

const VALUE_FLAGS = new Set([
  'server',
  'scopes',
  'scope',
  'token',
  'device-name',
  'type',
  'kind',
  'limit',
  'offset',
  'capability',
  'tag',
  'tags',
  'category',
  'title',
  'slug',
  'visibility',
  'summary',
  'file',
  'dir',
  'reason',
  'details',
  'accept-publisher-terms',
  'config-dir'
])

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = []
  const flags: Record<string, string | boolean> = {}

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=')
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx)
        const val = arg.slice(eqIdx + 1)
        flags[key] = val
        continue
      }
      const key = arg.slice(2)
      if (VALUE_FLAGS.has(key)) {
        const next = argv[i + 1]
        if (next === undefined || next.startsWith('--')) {
          throw new Error(`Flag --${key} requires a value.`)
        }
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
      continue
    }
    if (arg === '-h') {
      flags.help = true
      continue
    }
    if (arg === '-v') {
      flags.version = true
      continue
    }
    if (arg === '-y') {
      flags.yes = true
      continue
    }
    positionals.push(arg)
  }

  return { positionals, flags }
}

export function getStringFlag(
  flags: Record<string, string | boolean>,
  ...names: string[]
): string | undefined {
  for (const name of names) {
    const val = flags[name]
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim()
    }
  }
  return undefined
}

export function getBooleanFlag(
  flags: Record<string, string | boolean>,
  ...names: string[]
): boolean {
  for (const name of names) {
    const val = flags[name]
    if (val === true || val === 'true' || val === '1') {
      return true
    }
  }
  return false
}
