// `repo status` and `repo memory`: what this computer's checkouts hold. The host lists the projects;
// the files are read here, so neither command changes anything.
import type { RuntimeRepoList } from '../../shared/worktree/catalog/runtime-worktree-contracts'
import { inlineUntrusted, untrustedContent } from '../../shared/quoted-text-fence'
import { readClaudeProjectMemory } from '../../main/bots/repo-context/claude-project-memory'
import {
  describeCheckoutState,
  localGitRepos,
  readLocalCheckoutState
} from '../../main/bots/repo-context/local-checkout-state'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'

type ListedRepo = RuntimeRepoList['repos'][number]

const STATUS_TIMEOUT_MS = 10_000

async function localRepos(client: HandlerContext['client']) {
  if (client.isRemote) {
    throw new RuntimeClientError(
      'invalid_argument',
      "This reads checkouts on this computer; run it on the project's own computer."
    )
  }
  const listed = await client.call<RuntimeRepoList>('repo.list')
  return { listed, repos: localGitRepos(listed.result.repos) }
}

/** By `id:`, `name:` or `path:`, or any of the three bare. */
function selectRepos(repos: readonly ListedRepo[], selector: string): ListedRepo[] {
  const [, kind, value] = /^(id|name|path):(.*)$/s.exec(selector) ?? [null, null, selector]
  const matches = repos.filter(
    (repo) =>
      ((!kind || kind === 'id') && repo.id === value) ||
      ((!kind || kind === 'path') && repo.path === value) ||
      ((!kind || kind === 'name') && repo.displayName.toLowerCase() === value.toLowerCase())
  )
  if (matches.length === 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      `No Git project on this computer matches ${selector}. Run \`knotport repo list\` to see them.`
    )
  }
  return matches
}

export const showRepoStatus: CommandHandler = async ({ flags, client, json }) => {
  const { listed, repos } = await localRepos(client)
  const selector = getOptionalStringFlag(flags, 'repo')
  const checkouts = await Promise.all(
    (selector ? selectRepos(repos, selector) : repos).map(async (repo) => ({
      id: repo.id,
      name: repo.displayName,
      path: repo.path,
      state: await readLocalCheckoutState(repo.path, STATUS_TIMEOUT_MS)
    }))
  )
  printResult({ ...listed, result: { checkouts } }, json, ({ checkouts: shown }) =>
    shown.length === 0
      ? 'No Git projects on this computer.'
      : shown
          .map(
            ({ name, path, state }) =>
              `${inlineUntrusted(name)}: ${inlineUntrusted(path, 500)}, ${describeCheckoutState(state)}`
          )
          .join('\n')
  )
}

export const showRepoMemory: CommandHandler = async ({ flags, client, json }) => {
  const { listed, repos } = await localRepos(client)
  const matches = selectRepos(repos, getRequiredStringFlag(flags, 'project'))
  const projects = await Promise.all(
    matches.map(async (repo) => ({
      id: repo.id,
      name: repo.displayName,
      memory: await readClaudeProjectMemory(repo.path)
    }))
  )
  printResult({ ...listed, result: { projects } }, json, ({ projects: shown }) =>
    shown
      .map(({ name, memory }) => {
        if (!memory) {
          return `${inlineUntrusted(name)}: Claude Code has no saved notes about it.`
        }
        return [
          untrustedContent(`${name}/MEMORY.md`, memory.index ?? '(no index)'),
          ...(memory.truncated ? ['(Cut here; read the file for the rest.)'] : []),
          ...(memory.topics.length > 0
            ? [`Notes in ${memory.directory}: ${memory.topics.join(', ')}`]
            : [])
        ].join('\n')
      })
      .join('\n\n')
  )
}
