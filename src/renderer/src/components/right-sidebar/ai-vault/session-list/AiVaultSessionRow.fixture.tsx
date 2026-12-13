import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionWorktreeInfo } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-worktree'
import { VaultSessionRow } from './AiVaultSessionRow'

const noop = (): void => {}
const BRIEF =
  'You are working inside Knotport, a multi-agent IDE. You are a dispatched worker. Your task ID is: task_sample\n\n=== TASK ===\nUnify settings typography in both shells.'

function sampleSession(
  id: string,
  title: string,
  overrides: Partial<AiVaultSession> = {}
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the row reads only these fields.
  return {
    id: `local:claude:${id}`,
    executionHostId: 'local',
    agent: 'claude',
    sessionId: id,
    title,
    cwd: '/repos/sample',
    branch: 'main',
    model: 'claude-sample-model',
    filePath: `/tmp/${id}.jsonl`,
    codexHome: null,
    createdAt: null,
    updatedAt: new Date(Date.UTC(2026, 10, 14, 9, 0)).toISOString(),
    modifiedAt: 0,
    messageCount: 12,
    totalTokens: 0,
    firstUserPrompt: null,
    previewMessages: [{ role: 'assistant', text: 'Grouped the table by owner.', timestamp: null }],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null,
    structuredSession: null,
    ...overrides
  } as unknown as AiVaultSession
}

const worktree: AiVaultSessionWorktreeInfo = {
  status: 'active',
  label: 'sample',
  path: '/repos/sample'
}

const expanded = sampleSession('typography', 'Settings typography unification in both shells', {
  messageCount: 2007,
  firstUserPrompt: BRIEF,
  previewMessages: [
    { role: 'user', text: BRIEF, timestamp: null },
    {
      role: 'assistant',
      text: 'Both shells now read the compact scale from main.css; the second shell had its own 13px overrides, which I removed.',
      timestamp: null
    },
    {
      role: 'user',
      text: 'Titles in General still look larger than in Appearance. Can you check the section headers and the row titles on both pages?',
      timestamp: null
    },
    {
      role: 'assistant',
      text: "The usage service is still returning 502, so I can't run its startup checks; I'll note that in the report. Looking at the screenshots first.",
      timestamp: null
    }
  ]
})

function row(session: AiVaultSession, detailsExpanded: boolean) {
  return (
    <VaultSessionRow
      key={session.id}
      session={session}
      liveState={null}
      resumeStartup={{ command: '' }}
      realHomeResumeStartup={{ command: '' }}
      worktreeInfo={worktree}
      vaultScope="all"
      detailsExpanded={detailsExpanded}
      resumeDisabled={false}
      onToggleDetails={noop}
      showJumpToWorktree={false}
      onResume={noop}
      resumeLabel="Resume"
      resumeActions={{
        worktree: { worktreeId: 'repo-1::/repos/sample', disabled: false },
        newTab: { worktreeId: 'repo-1::/repos/sample', disabled: false }
      }}
      onResumeInWorktree={noop}
      onResumeInNewTab={noop}
      onResumeInNewChat={noop}
      onContinueInNewSession={noop}
      onOpenLog={noop}
      onCopyId={noop}
    />
  )
}

export const expandedCard = defineFixture({
  width: 340,
  render: () => (
    <div className="bg-sidebar">
      {row(sampleSession('popovers', 'Status bar usage popovers in glass'), false)}
      {row(expanded, true)}
      {row(sampleSession('reconnect', 'Reconnect banner keeps reappearing after sleep'), false)}
    </div>
  )
})

export const resumeMenuOpen = defineFixture({
  width: 340,
  render: () => <div className="bg-sidebar">{row(expanded, true)}</div>,
  interact: (frame) => {
    const trigger = frame.querySelector<HTMLButtonElement>('[aria-label="More ways to resume"]')
    trigger?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  }
})
