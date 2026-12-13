import { memo } from 'react'
import { act, cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import { searchHit } from '../../../../../../shared/ai-vault/search/ai-vault-search-test-fixture'
import { useAppStore } from '../../../../store/index'
import { SessionAccountSection } from './AiVaultSessionAccount'
import { useAiVaultSessionAccount } from './ai-vault-session-account'
import { aiVaultSearchHitToSession } from '../search/ai-vault-search-session'

export async function flushAccountWork(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

export function installAccountFixture(): void {
  const original = useAppStore.getState()
  beforeEach(() => {
    vi.stubGlobal('api', {
      aiVault: { getFirstUserPrompt: vi.fn().mockResolvedValue({ prompt: null }) }
    })
  })
  afterEach(async () => {
    cleanup()
    await flushAccountWork()
    useAppStore.setState(original, true)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
}

export const accountRenders = new Map<string, number>()
export const AccountCard = memo(function AccountCard({ session }: { session: AiVaultSession }) {
  const label = useAiVaultSessionAccount(session)
  accountRenders.set(session.id, (accountRenders.get(session.id) ?? 0) + 1)
  return (
    <div data-testid={session.id}>
      <SessionAccountSection accountLabel={label} />
    </div>
  )
})
export function accountCards(sessions: AiVaultSession[]) {
  return sessions.map((session) => <AccountCard key={session.id} session={session} />)
}

export function accountSettings(size = 1): GlobalSettings {
  return {
    ...getDefaultSettings('/session-account-render'),
    activeClaudeManagedAccountId: 'different-selection',
    activeCodexManagedAccountId: 'different-selection',
    claudeManagedAccounts: Array.from({ length: size }, (_, index) => ({
      id: `claude-${index}`,
      email: `claude-${index}@example.com`,
      managedAuthPath: `/accounts/claude-${index}`,
      authMethod: 'unknown' as const,
      createdAt: 1,
      updatedAt: 1,
      lastAuthenticatedAt: 1
    })),
    codexManagedAccounts: Array.from({ length: size }, (_, index) => ({
      id: `codex-${index}`,
      email: `codex-${index}@example.com`,
      managedHomePath: `/accounts/codex-${index}`,
      createdAt: 1,
      updatedAt: 1,
      lastAuthenticatedAt: 1
    }))
  }
}

export function recordedSession(agent: 'claude' | 'codex', index = 0): AiVaultSession {
  return {
    ...aiVaultSearchHitToSession(searchHit(), 'local'),
    id: `${agent}-${index}`,
    agent,
    accountHome: {
      variable: agent === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
      path: `/accounts/${agent}-${index}`
    }
  }
}
