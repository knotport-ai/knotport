import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished } from 'vitest'
import {
  recordedSessionReadScope,
  sharedTempReadRoots
} from '../../../../../security/session-read-scope'
import { agentJournalSubmissionKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { createClaudeCodeProcessSpawn } from '../../../../../claude/child-process/claude-agent-sdk-process-spawn'
import { authorizeClaudeOrdinaryOwnerMessage } from '../../../../../claude/claude-ordinary-owner-message'
import { claudePromptUuidForSubmission } from '../../../../../claude/structured/lifecycle/claude-structured-session-id'
import { prepareWorkspaceSandbox } from '../../../../../security/workspace-sandbox-guard'
import type { AgentSandboxLaunchOptions } from '../../../../../security/universal-agent-sandbox'

// Run a local, read-only shell instead of an online model, through the actual SDK spawn hook.
// macOS allows the Guard to read temporary directories. Keep the synthetic home outside them.
export function canTestHomeRead() {
  return !sharedTempReadRoots('darwin').some((root) => process.cwd().startsWith(`${root}/`))
}

export function maintenanceFixture() {
  const home = mkdtempSync(join(process.cwd(), '.test-owner-scan-'))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const cwd = join(home, 'workspace')
  mkdirSync(cwd)
  mkdirSync(join(home, 'Library', 'Example'), { recursive: true })
  writeFileSync(join(home, 'Library', 'Example', 'sample'), 'fixture')
  const repo = join(home, 'repo')
  const worktree = join(home, 'review')
  const env = { HOME: home, PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' }
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { env, stdio: 'pipe' })
  git('init', '-q', repo)
  git('-C', repo, 'worktree', 'add', '--orphan', '-b', 'review/test', worktree)
  writeFileSync(join(worktree, 'change.txt'), 'fixture')
  git('-C', worktree, 'add', 'change.txt')
  writeFileSync(join(worktree, 'change.txt'), 'changed')
  return async function checkMaintenanceRead(
    sandbox: AgentSandboxLaunchOptions,
    delegated: boolean
  ) {
    await prepareWorkspaceSandbox()
    const spawner = createClaudeCodeProcessSpawn(undefined, 'darwin', {
      pathToClaudeCodeExecutable: '/bin/sh',
      sandbox: { ...sandbox, homeDir: home, shimDir: join(cwd, 'shims') }
    })
    const child = spawner.spawn({
      command: '/bin/sh',
      args: [
        '-c',
        [
          'read -r go || exit 3',
          'if /usr/bin/git --no-optional-locks -C "$HOME/review" status --porcelain 2>/dev/null | /usr/bin/grep -q "change.txt" && /usr/bin/git -C "$HOME/review" diff --no-ext-diff 2>/dev/null | /usr/bin/grep -q "^+changed"; then echo review-ok; else echo review-denied; fi',
          'listing=$(/bin/ls "$HOME" 2>&1) || case "$listing" in *"Operation not permitted"*) echo list-denied ;; *) echo list-error ;; esac',
          'scan=$(/usr/bin/du -sk "$HOME/Library/Example" 2>&1) && echo scan-ok || case "$scan" in *"Operation not permitted"*) echo scan-denied ;; *) echo scan-error ;; esac'
        ].join('\n')
      ],
      cwd,
      env: { PATH: '/usr/bin:/bin', HOME: home, LC_ALL: 'C' },
      signal: new AbortController().signal
    })
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk.toString()
    })
    const done = once(child.stdout, 'end')
    await spawner.spawned
    try {
      const grant = sandbox.ordinaryOwnerLaunch
      expect(Boolean(grant)).toBe(delegated)
      if (grant) {
        expect(grant.claimed).toBe(true)
        await authorizeClaudeOrdinaryOwnerMessage(grant, {
          type: 'user',
          uuid: claudePromptUuidForSubmission(
            grant.sessionId,
            agentJournalSubmissionKey(grant.messageId)
          )
        })
      }
      expect(recordedSessionReadScope(sandbox.sessionId!)?.kind).toBe(
        delegated ? 'unrestricted' : 'roots'
      )
      child.stdin.write('go\n')
      await done
      expect(output.trim()).toBe(
        delegated ? 'review-ok\nscan-ok' : 'review-denied\nlist-denied\nscan-denied'
      )
    } finally {
      child.stdin.end()
    }
  }
}
