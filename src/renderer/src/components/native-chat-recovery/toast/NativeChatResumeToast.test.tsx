// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  launchResumeSessionIds,
  type ResumeCandidate
} from '../tree/native-chat-resume-on-restart-grouping'
import type { ResumeRun } from '../runs/native-chat-resume-run'
import { resumeToastView } from './native-chat-resume-toast-view'
import { NativeChatResumeToast } from './NativeChatResumeToast'

const NOW = 1_800_000_000_000
const DIRTY_XML_TITLE =
  '<frozen_turn_identity> conversation_id: 68d7cc4a-4000-417f-a80c-196787023c6a conversation_kind: direct'

afterEach(() => {
  cleanup()
})

function makeCandidate(overrides: Partial<ResumeCandidate> = {}): ResumeCandidate {
  return {
    sessionId: 'bot-group-member-68d7cc4a',
    workspaceId: 'folder:bot-1',
    agent: 'claude',
    trigger: 'update',
    latestPrompt: DIRTY_XML_TITLE,
    recordedAt: NOW - 60_000,
    ...overrides
  }
}

describe('NativeChatResumeToast', () => {
  it('sanitizes legacy <frozen_turn_identity> target names and prompts instead of leaking XML', () => {
    const candidate = makeCandidate()
    const run: ResumeRun = {
      startedAt: NOW,
      startedBy: 'launch',
      entries: [{ candidate }],
      inFlight: true
    }

    const { container } = render(
      <NativeChatResumeToast
        view={resumeToastView(run, [candidate], new Map())}
        listedAt={NOW}
        nameFor={() => DIRTY_XML_TITLE}
        onResume={vi.fn()}
        onRowAction={vi.fn()}
        onOpenSettings={vi.fn()}
        onClose={vi.fn()}
      />
    )

    const text = container.textContent ?? ''
    expect(text).toContain('Resuming Chat…')
    expect(text).not.toContain('<frozen_turn_identity>')
    expect(text).not.toContain('conversation_id:')
    expect(text).not.toContain('Resuming  …')
  })

  it('extracts clean trigger text when latestPrompt is a full shared-turn envelope and falls back cleanly for non-bot sessions', () => {
    const fullEnvelopeCandidate = makeCandidate({
      sessionId: 'bot-group-member-clean',
      latestPrompt: [
        '<frozen_turn_identity>',
        'conversation_id: 68d7cc4a-4000-417f-a80c-196787023c6a',
        '</frozen_turn_identity>',
        '',
        'Trigger message (m1):',
        'Check the PR status'
      ].join('\n')
    })
    const dirtyRegularCandidate = makeCandidate({
      sessionId: 'regular-session-1',
      latestPrompt: DIRTY_XML_TITLE
    })

    render(
      <NativeChatResumeToast
        view={resumeToastView(null, [fullEnvelopeCandidate, dirtyRegularCandidate], new Map())}
        listedAt={NOW}
        defaultExpanded
        nameFor={(_id, fallback) => fallback}
        onResume={vi.fn()}
        onRowAction={vi.fn()}
        onOpenSettings={vi.fn()}
        onClose={vi.fn()}
      />
    )

    expect(screen.getByText('Check the PR status')).toBeTruthy()
    expect(screen.getByText('Untitled agent')).toBeTruthy()
    expect(screen.queryByText(/frozen_turn_identity/i)).toBeNull()
    expect(screen.queryByText(/conversation_id:/i)).toBeNull()
  })
})

it('only resumes historical workers explicitly and excludes unverified recipes from Resume', () => {
  const explicit = makeCandidate({
    surface: 'terminal',
    sessionId: 'legacy',
    workerRecovery: 'explicit'
  })
  const fresh = makeCandidate({
    surface: 'terminal',
    sessionId: 'unknown',
    workerRecovery: 'fresh'
  })
  expect(launchResumeSessionIds([fresh, explicit])).toEqual([])
  const view = resumeToastView(null, [fresh, explicit], new Map())
  expect(view.resumable).toEqual(['legacy'])
  expect(view.retryable).toEqual([])
  render(
    <NativeChatResumeToast
      view={view}
      listedAt={NOW}
      defaultExpanded
      nameFor={(_id, fallback) => fallback}
      onResume={vi.fn()}
      onRowAction={vi.fn()}
      onOpenSettings={vi.fn()}
      onClose={vi.fn()}
    />
  )
  expect(screen.getByText(/Previous permissions could not be verified/)).toBeTruthy()
})
