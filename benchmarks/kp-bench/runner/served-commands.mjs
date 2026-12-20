/**
 * Cross-checks the knotport commands the served bot preambles name against the stand-in host.
 *
 * The table beside the eval host maps each command to the host methods it calls. A command the
 * preambles name must be in the table; each of its methods must be served by a stand-in source (a
 * `case '<method>'` or `method === '<method>'` branch) unless the table declares it unserved, and
 * a method declared unserved must not have become served.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
export const SERVED_COMMANDS_TABLE_PATH = path.join(
  REPO_ROOT,
  'src/cli/bot-orchestration-eval/bot-orchestration-eval-served-commands.json'
)

const COMMAND_MENTION = /(?:\$\{BOT_KNOTPORT_CLI\}|`knotport) ([a-z][a-z-]*(?: [a-z][a-z-]*){0,3})/g
const SERVED_BRANCH = /(?:\bcase\s+|(?<![.\w])method\s*[!=]==\s*)'([a-zA-Z]+(?:\.[a-zA-Z]+)+)'/g

function finding(file, line, rule, description, match) {
  return { file, line, rule, description, match }
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

/** The table key a mention names: its longest leading word run that the table lists. */
export function resolveCommand(words, commands) {
  const parts = words.split(' ')
  for (let size = parts.length; size > 0; size -= 1) {
    const key = parts.slice(0, size).join(' ')
    if (Object.hasOwn(commands, key)) {
      return key
    }
  }
  return null
}

export function extractCommandMentions(text) {
  return [...text.matchAll(COMMAND_MENTION)].map((match) => ({
    words: match[1],
    line: lineOf(text, match.index)
  }))
}

function sourceFiles(repoRoot, entry) {
  const absolute = path.join(repoRoot, entry)
  if (!existsSync(absolute)) {
    return []
  }
  if (!statSync(absolute).isDirectory()) {
    return [absolute]
  }
  return readdirSync(absolute)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .toSorted()
    .map((name) => path.join(absolute, name))
}

/** Every method a stand-in source answers in a switch case or a method comparison. */
export function collectServedMethods(texts) {
  const served = new Set()
  for (const text of texts) {
    for (const match of text.matchAll(SERVED_BRANCH)) {
      served.add(match[1])
    }
  }
  return served
}

export function checkServedCommands({
  repoRoot = REPO_ROOT,
  tablePath = SERVED_COMMANDS_TABLE_PATH
} = {}) {
  const table = JSON.parse(readFileSync(tablePath, 'utf8'))
  const tableFile = path.relative(repoRoot, tablePath)
  const findings = []
  const missingSources = [...table.preambleSources, ...table.standInSources].filter(
    (entry) => !existsSync(path.join(repoRoot, entry))
  )
  for (const entry of missingSources) {
    findings.push(
      finding(tableFile, 1, 'served-command-missing-source', 'Listed source does not exist', entry)
    )
  }
  const served = collectServedMethods(
    table.standInSources.flatMap((entry) =>
      sourceFiles(repoRoot, entry).map((file) => readFileSync(file, 'utf8'))
    )
  )
  const mentioned = new Set()
  for (const source of table.preambleSources) {
    for (const file of sourceFiles(repoRoot, source)) {
      const relative = path.relative(repoRoot, file)
      for (const mention of extractCommandMentions(readFileSync(file, 'utf8'))) {
        const command = resolveCommand(mention.words, table.commands)
        if (command) {
          mentioned.add(command)
          continue
        }
        findings.push(
          finding(
            relative,
            mention.line,
            'served-command-unmapped',
            'Preamble names a knotport command the served-command table does not map',
            `knotport ${mention.words}`
          )
        )
      }
    }
  }
  for (const [command, entry] of Object.entries(table.commands)) {
    const unservedMethods = entry.methods.filter((method) => !served.has(method))
    if (entry.unserved || entry.local) {
      if (entry.unserved && entry.methods.length > 0 && unservedMethods.length === 0) {
        findings.push(
          finding(
            tableFile,
            1,
            'served-command-stale-unserved',
            'Table declares a command unserved that the stand-in now serves',
            command
          )
        )
      }
      continue
    }
    for (const method of unservedMethods) {
      findings.push(
        finding(
          tableFile,
          1,
          'served-command-unserved',
          `"${command}" calls a method no stand-in source serves`,
          method
        )
      )
    }
  }
  return {
    ok: findings.length === 0,
    commandsMentioned: [...mentioned].toSorted(),
    methodsServed: served.size,
    findings
  }
}
