// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { toast } from 'sonner'
import * as providerAccountsClient from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { useAccountsPaneRoster } from './use-accounts-pane-roster'

type Handlers = Parameters<typeof providerAccountsClient.watchProviderAccounts>[1]

const SAVED_AT = Date.UTC(2026, 11, 20, 9, 30)
const saved = { createdAt: SAVED_AT, updatedAt: SAVED_AT, lastAuthenticatedAt: SAVED_AT }
const claudeRoster: ReturnType<typeof providerAccountsClient.emptyClaudeAccountsState> = {
  ...providerAccountsClient.emptyClaudeAccountsState(),
  accounts: [{ id: 'c1', email: 'mara@example.test', authMethod: 'subscription-oauth', ...saved }]
}
const codexRoster: ReturnType<typeof providerAccountsClient.emptyCodexAccountsState> = {
  ...providerAccountsClient.emptyCodexAccountsState(),
  accounts: [{ id: 'x1', email: 'mara@example.test', ...saved }]
}

function snapshot(failedProviders?: ('claude' | 'codex')[]) {
  return {
    claude: failedProviders?.includes('claude')
      ? providerAccountsClient.emptyClaudeAccountsState()
      : claudeRoster,
    codex: failedProviders?.includes('codex')
      ? providerAccountsClient.emptyCodexAccountsState()
      : codexRoster,
    rateLimits: null,
    ...(failedProviders ? { failedProviders } : {})
  }
}

/** Answers the way the local watcher does: the healthy lists, then one error per failed list. */
function answer(handlers: Handlers, failed: ('claude' | 'codex')[]): void {
  act(() => {
    if (failed.length === 2) {
      handlers.onError(new AggregateError([], 'both lists failed'))
      return
    }
    handlers.onSnapshot(snapshot(failed.length > 0 ? failed : undefined))
    for (const provider of failed) {
      handlers.onError(new Error(`${provider} list failed`))
    }
  })
}

let watchers: Handlers[] = []
let latest: ReturnType<typeof useAccountsPaneRoster> | null = null
let toastSpy: ReturnType<typeof vi.spyOn>
let logSpy: ReturnType<typeof vi.spyOn>

function Harness({ scope }: { scope: string | null }) {
  latest = useAccountsPaneRoster(scope)
  return null
}

function roster(): ReturnType<typeof useAccountsPaneRoster> {
  if (!latest) {
    throw new Error('the harness has not rendered')
  }
  return latest
}

describe('useAccountsPaneRoster', () => {
  beforeEach(() => {
    watchers = []
    latest = null
    vi.spyOn(providerAccountsClient, 'watchProviderAccounts').mockImplementation((_owner, cbs) => {
      watchers.push(cbs)
      return { close: vi.fn() }
    })
    toastSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')
    logSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('leaves only Claude unknown when only its list is rejected', () => {
    render(<Harness scope="env-claude-down" />)
    answer(watchers[0]!, ['claude'])

    expect(roster().rosterAnswered).toBe(true)
    expect(roster().claudeAccountsLoaded).toBe(false)
    expect(roster().codexAccountsLoaded).toBe(true)
    expect(roster().ownerCodexAccounts.accounts).toHaveLength(1)
    // Claude's own place says it couldn't load, so no toast says it again.
    expect(toastSpy).not.toHaveBeenCalled()
    expect(logSpy).toHaveBeenCalledWith(
      '[accounts] provider accounts failed to load',
      expect.any(Error)
    )
  })

  it('leaves only Codex unknown when only its list is rejected', () => {
    render(<Harness scope="env-codex-down" />)
    answer(watchers[0]!, ['codex'])

    expect(roster().rosterAnswered).toBe(true)
    expect(roster().codexAccountsLoaded).toBe(false)
    expect(roster().claudeAccountsLoaded).toBe(true)
    expect(roster().ownerClaudeAccounts.accounts).toHaveLength(1)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it('keeps the one remembered list and reads both again when both are rejected later', () => {
    const first = render(<Harness scope="env-claude-remembered" />)
    answer(watchers[0]!, ['codex'])
    first.unmount()

    // Back on the page with only Claude remembered, and both lists now rejected.
    render(<Harness scope="env-claude-remembered" />)
    expect(roster().claudeAccountsLoaded).toBe(true)
    answer(watchers[1]!, ['claude', 'codex'])

    expect(roster().ownerClaudeAccounts.accounts).toHaveLength(1)
    expect(roster().claudeAccountsLoaded).toBe(true)
    expect(roster().codexAccountsLoaded).toBe(false)
    expect(toastSpy).not.toHaveBeenCalled()

    act(() => roster().reloadRoster())
    expect(roster().rosterLoading).toBe(true)
    expect(watchers).toHaveLength(3)
    answer(watchers[2]!, [])
    expect(roster().rosterLoading).toBe(false)
    expect(roster().codexAccountsLoaded).toBe(true)
    expect(roster().ownerCodexAccounts.accounts).toHaveLength(1)
  })

  it('keeps both lists and says so once in a toast when a reload of known lists fails', () => {
    const { rerender } = render(<Harness scope={null} />)
    answer(watchers[0]!, [])

    act(() => roster().reloadRoster())
    rerender(<Harness scope={null} />)
    expect(watchers).toHaveLength(2)
    answer(watchers[1]!, ['claude', 'codex'])
    expect(roster().claudeAccountsLoaded).toBe(true)
    expect(roster().codexAccountsLoaded).toBe(true)
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy).toHaveBeenCalledWith('Could not load provider accounts.')

    // A host nothing is known of answers with a failure in place, not a toast.
    rerender(<Harness scope="env-remote" />)
    expect(watchers).toHaveLength(3)
    answer(watchers[2]!, ['claude', 'codex'])
    expect(roster().rosterAnswered).toBe(true)
    expect(roster().claudeAccountsLoaded).toBe(false)
    expect(roster().codexAccountsLoaded).toBe(false)
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })
})
