import { KnotportRuntimeService } from '../../../knotport-runtime'
import type { RuntimeTerminalCreate } from '../../../../../shared/terminal/runtime/runtime-terminal-create-contract'
import { setStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readWorkerResumeSession } from '../../db/dispatch-context/worker-follow-up-lineage'
import { seedLostWorker } from './lost-worker.test-fixture'
import { agentPermissionArgs } from '../../../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../db/orchestration-db'
import { TerminalWorkerRestartResume } from './terminal-worker-restart-resume'
import { TerminalWorkerRestartOffers } from './terminal-worker-restart-offers'
import { observeWorker, reconsiderRestAfterWait } from '../turn-stops/worker-presence-report'
import { resolveTerminalWorkerDispatch } from '../turn-stops/terminal-worker-dispatch'

let db: OrchestrationDb | undefined
afterEach(() => db?.close())

/** A worker a restart took; `index` adds another to the same database. */
function lostWorker(presence: 'working' | 'resting' | 'prompt', index = 0): string {
  if (index === 0) {
    db = new OrchestrationDb(':memory:')
  }
  return seedLostWorker(db!, presence, index)
}

function owner(
  overrides: {
    incarnation?: () => string
    agent?: 'claude' | 'codex'
    paneKey?: string
    mode?: 'ask' | 'full-access' | 'saved-thread'
    reopen?: () => Promise<{ handle: string } | null>
    handleForPane?: () => string
    sendPrompt?: () => Promise<boolean | { withheldFor: 'terminal-input' }>
    reportResting?: () => Promise<void>
    waitForAgentReady?: () => Promise<boolean>
    closeTerminal?: () => Promise<undefined>
    decideHeldRest?: (dispatchId: string) => void
    offersChanged?: () => void
    resumeWorkOnRestart?: boolean | (() => boolean)
    paneConversation?: 'own' | 'other' | 'unknown'
    paneSessions?: () => string[]
    setTimer?: (run: () => void, delayMs: number) => { cancel: () => void }
  } = {}
) {
  const incarnation =
    overrides.incarnation ?? (() => 'pty-new:22222222-2222-4222-8222-222222222222')
  let livePane = overrides.paneKey ?? 'tab_new:leaf_new'
  const sendPrompt = vi.fn(overrides.sendPrompt ?? (async () => true))
  const resume = new TerminalWorkerRestartResume({
    runtime: {
      ensureStructuredAgentSessionHost: async () => {},
      getLaunchStatementForPaneKey: () => ({
        workerPermission: overrides.mode ?? 'ask',
        agentArgs:
          overrides.mode === 'saved-thread'
            ? ''
            : agentPermissionArgs(overrides.agent ?? 'codex', overrides.mode ?? 'ask'),
        agentEnv: {}
      })
    },
    getDb: () => db ?? null,
    resumeWorkOnRestart: () =>
      typeof overrides.resumeWorkOnRestart === 'function'
        ? overrides.resumeWorkOnRestart()
        : (overrides.resumeWorkOnRestart ?? true),
    reopen: async () => {
      const result = overrides.reopen ? await overrides.reopen() : { handle: 'term_resumed' }
      livePane = 'tab_new:leaf_new'
      return (
        result && {
          ...result,
          resumedPane: { paneKey: livePane, processIncarnation: incarnation() }
        }
      )
    },
    closeTerminal: overrides.closeTerminal ?? (async () => undefined),
    reportResting: overrides.reportResting ?? (async () => undefined),
    reportContinueWithheld: async () => undefined,
    decideHeldRest: overrides.decideHeldRest ?? (() => {}),
    offersChanged: overrides.offersChanged ?? (() => {}),
    terminalAuthority: (handle) => ({
      paneKey: handle === 'term_reopened' ? 'tab_new:leaf_new' : livePane,
      processIncarnation: incarnation()
    }),
    handleForPane: (paneKey) => {
      livePane = paneKey
      return overrides.handleForPane?.() ?? 'term_resumed'
    },
    paneConversation: (key) =>
      key === 'tab_new:leaf_new' ? 'unknown' : (overrides.paneConversation ?? 'unknown'),
    paneSessions: overrides.paneSessions ?? (() => []),
    waitForAgentReady: overrides.waitForAgentReady ?? (async () => true),
    sendPrompt,
    setTimer: overrides.setTimer ?? (() => ({ cancel: () => {} }))
  })
  return { resume, sendPrompt }
}

describe('TerminalWorkerRestartResume', () => {
  it('asks only a worker cut mid-turn to continue', async () => {
    for (const presence of ['working', 'resting', 'prompt'] as const) {
      const dispatchId = lostWorker(presence)
      const { resume, sendPrompt } = owner()
      expect(resume.holdForReopen(dispatchId, vi.fn())).toBe(true)
      resume.settleStartup()
      await vi.waitFor(() =>
        expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_resumed')
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sendPrompt).toHaveBeenCalledTimes(presence === 'working' ? 1 : 0)
      db!.close()
      db = undefined
    }
  })

  it('tells the coordinator a resumed worker rests when it did not take its continue prompt', async () => {
    const dispatchId = lostWorker('working')
    const reportResting = vi.fn(async () => undefined)
    const { resume, sendPrompt } = owner({ sendPrompt: async () => false, reportResting })
    resume.holdForReopen(dispatchId, vi.fn())
    resume.settleStartup()
    await vi.waitFor(() => expect(reportResting).toHaveBeenCalledWith('tab_new:leaf_new'))
    expect(sendPrompt).toHaveBeenCalledTimes(1)
  })

  it('does not ask a resumed worker to continue once its coordinator stopped it', async () => {
    const dispatchId = lostWorker('working')
    let stop = (): void => {}
    const { resume, sendPrompt } = owner({
      waitForAgentReady: () =>
        new Promise((resolve) => {
          stop = () => {
            db!.db
              .prepare("UPDATE worker_dispatches SET state = 'stopping' WHERE dispatch_id = ?")
              .run(dispatchId)
            resolve(true)
          }
        })
    })
    resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
    await vi.waitFor(() =>
      expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_resumed')
    )
    stop()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sendPrompt).not.toHaveBeenCalled()
  })

  it('tells the coordinator a resumed worker rests when a wait its lost terminal ran held the report back', async () => {
    const dispatchId = lostWorker('working')
    const reportDeps = { getDb: () => db!, isWaitingForMail: () => false, notify: vi.fn() }
    // It rested while waiting for mail, so its report was held for that wait; the reboot ended it.
    observeWorker(
      db!,
      { kind: 'local', dispatch: db!.getDispatchContextById(dispatchId)! },
      {
        presence: 'at-rest',
        fence: 'turn:turn-1',
        legacyStopKey: 'turn:turn-1',
        rest: { from: 'term_lost', reason: 'needs-input', lastOutput: undefined }
      },
      { ...reportDeps, isWaitingForMail: () => true }
    )
    const escalations = () =>
      db!.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE type = 'escalation'").get()
    expect(escalations()).toEqual({ n: 0 })
    const { resume } = owner({
      decideHeldRest: (id) => reconsiderRestAfterWait(`dispatch:${id}`, reportDeps)
    })
    resume.holdForReopen(dispatchId, vi.fn())
    resume.settleStartup()
    await vi.waitFor(() => expect(escalations()).toEqual({ n: 1 }))
  })

  it('with Resume work on restart off, offers the worker and starts nothing until a person acts', () => {
    const dispatchId = lostWorker('working')
    const reopen = vi.fn(async () => ({ handle: 'term_resumed' }))
    const offersChanged = vi.fn()
    const { resume } = owner({ reopen, offersChanged, resumeWorkOnRestart: false })
    expect(resume.holdForReopen(dispatchId, vi.fn())).toBe(true)
    resume.settleStartup()
    expect(reopen).not.toHaveBeenCalled()
    expect(offersChanged).toHaveBeenCalledTimes(1)
    // The restart's own stop report stays silent about it, as about a chat whose cut waits on a person.
    expect(resume.isResumingThisStart(dispatchId)).toBe(true)
  })

  it('resumes an offered pane that has not shown its agent once it does, asking a cut turn to go on', async () => {
    const dispatchId = lostWorker('working')
    const offersChanged = vi.fn()
    const { resume, sendPrompt } = owner({ offersChanged, resumeWorkOnRestart: false })
    expect(resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())).toBe(true)
    // The person chose Resume before the window brought the conversation back in its pane: the
    // answer waits for the agent, so the toast never says resumed before it is.
    let answered: boolean | undefined
    void resume.resumeOffered(dispatchId, vi.fn()).then((resumed) => (answered = resumed))
    expect(db!.getWorkerDispatch(dispatchId)?.stage).toBe('restart_resumed')
    // Resume pressed again, as from a second window: the same answer, once it is known.
    let repeated: boolean | undefined
    void resume.resumeOffered(dispatchId, vi.fn()).then((resumed) => (repeated = resumed))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(answered).toBeUndefined()
    expect(repeated).toBeUndefined()
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
    await vi.waitFor(() => expect(answered).toBe(true))
    expect(repeated).toBe(true)
    await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledTimes(1))
    expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_resumed')
  })

  it("keeps an offered worker's own turn stops from its coordinator until a person acts", () => {
    const dispatchId = lostWorker('resting')
    const turnStops = {
      getDb: () => db!,
      getHandle: () => 'term_lost',
      getProcessIncarnation: () => null
    }
    expect(resolveTerminalWorkerDispatch(turnStops, 'tab_lost:leaf_lost')).not.toBeNull()
    owner({ resumeWorkOnRestart: false }).resume.holdForReopen(dispatchId, vi.fn())
    expect(resolveTerminalWorkerDispatch(turnStops, 'tab_lost:leaf_lost')).toBeNull()
  })

  for (const inPane of ['unknown', 'other'] as const) {
    it(`resumes an offered worker bound in place ${inPane === 'unknown' ? 'in its pane' : 'elsewhere once another agent took its pane'}`, async () => {
      const dispatchId = lostWorker('working')
      const reopen = vi.fn(async () => ({ handle: 'term_reopened' }))
      const { resume, sendPrompt } = owner({
        reopen,
        resumeWorkOnRestart: false,
        paneConversation: inPane
      })
      resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())
      resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
      await vi.waitFor(() =>
        expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_resumed')
      )
      // Its resting agent has not had a live turn since the restart: its pane is still its own.
      await resume.resumeOffered(dispatchId, vi.fn())
      expect(reopen).toHaveBeenCalledTimes(inPane === 'unknown' ? 0 : 1)
      if (inPane === 'unknown') {
        await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledTimes(1))
      }
    })
  }

  it('does not raise an offer again that a person was already shown', () => {
    const dispatchId = lostWorker('resting')
    const offersChanged = vi.fn()
    const { resume } = owner({ offersChanged, resumeWorkOnRestart: false })
    expect(resume.holdForReopen(dispatchId, vi.fn())).toBe(true)
    // A later sweep in the same run, or the next start, finds it offered already.
    expect(resume.holdForReopen(dispatchId, vi.fn())).toBe(true)
    db!.db
      .prepare(
        "UPDATE worker_dispatches SET updated_at = '2026-01-01 00:00:00' WHERE dispatch_id = ?"
      )
      .run(dispatchId)
    const next = owner({ offersChanged, resumeWorkOnRestart: false }).resume
    expect(next.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())).toBe(true)
    expect(offersChanged).toHaveBeenCalledTimes(1)
    // Its age in the toast stays the time it was first offered.
    expect(db!.getWorkerDispatch(dispatchId)?.updated_at).toBe('2026-01-01 00:00:00')
  })

  it('reports the worker lost once when its conversation cannot reopen', async () => {
    const dispatchId = lostWorker('working')
    const fail = vi.fn()
    const { resume } = owner({ reopen: async () => null })
    expect(resume.holdForReopen(dispatchId, fail)).toBe(true)
    // A second sweep of the same worker before it reopens is the same hold.
    expect(resume.holdForReopen(dispatchId, fail)).toBe(true)
    resume.settleStartup()
    await vi.waitFor(() => expect(fail).toHaveBeenCalledTimes(1))
    expect(resume.isHeld(dispatchId)).toBe(false)
  })

  it('reports the worker lost when its conversation reopens as a bare shell', async () => {
    const dispatchId = lostWorker('resting')
    const fail = vi.fn()
    const closeTerminal = vi.fn(async () => undefined)
    const { resume } = owner({ waitForAgentReady: async () => false, closeTerminal })
    resume.holdForReopen(dispatchId, fail)
    resume.settleStartup()
    await vi.waitFor(() => expect(fail).toHaveBeenCalledTimes(1))
    expect(closeTerminal).toHaveBeenCalledWith('term_resumed')
    expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_lost')
  })

  it('starts nothing for a held Dispatch its coordinator stops before startup settles', async () => {
    const dispatchId = lostWorker('working')
    const reopen = vi.fn(async () => ({ handle: 'term_resumed' }))
    const { resume } = owner({ reopen })
    const fail = vi.fn()
    expect(resume.holdForReopen(dispatchId, fail)).toBe(true)
    db!.db
      .prepare("UPDATE worker_dispatches SET state = 'stopping' WHERE dispatch_id = ?")
      .run(dispatchId)
    resume.settleStartup()
    // Today's outcome settles the stop for a terminal that is gone.
    await vi.waitFor(() => expect(fail).toHaveBeenCalledTimes(1))
    expect(reopen).not.toHaveBeenCalled()
  })

  it('never resumes a Dispatch its coordinator stopped', () => {
    const dispatchId = lostWorker('working')
    db!.db
      .prepare("UPDATE worker_dispatches SET state = 'stopping' WHERE dispatch_id = ?")
      .run(dispatchId)
    expect(owner().resume.holdForReopen(dispatchId, vi.fn())).toBe(false)
  })

  it('binds a pane started again in place only to the worker’s own conversation', async () => {
    const dispatchId = lostWorker('resting')
    const reopen = vi.fn(async () => ({ handle: 'term_reopened' }))
    const { resume } = owner({ reopen })
    expect(resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())).toBe(true)
    // A later recovery pass must not open the conversation a second time beside the pane.
    resume.settleStartup()
    expect(resume.holdForReopen(dispatchId, vi.fn())).toBe(true)
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'another-agent' }])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_lost')
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
    await vi.waitFor(() =>
      expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_resumed')
    )
    expect(reopen).not.toHaveBeenCalled()
  })

  it('keeps a worker offered while the setting was off waiting on a person once it is turned on', async () => {
    const reboot = lostWorker('working')
    const crash = lostWorker('working', 1)
    let setting = false
    const reopen = vi.fn(async () => ({ handle: 'term_reopened' }))
    const { resume, sendPrompt } = owner({ reopen, resumeWorkOnRestart: () => setting })
    resume.holdForReopen(reboot, vi.fn())
    resume.holdForReopen(crash, vi.fn())
    setting = true
    // Later sweeps in the same run find both offered, one reopening and one starting again in place.
    expect(resume.holdForReopen(reboot, vi.fn())).toBe(true)
    resume.settleStartup()
    expect(resume.holdInPlace(crash, 'tab_lost:leaf_lost1', 'pty-lost:old', vi.fn())).toBe(true)
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost1', sessionId: 'thread-1' }])
    await vi.waitFor(() =>
      expect(db!.getDispatchContextById(crash)?.assignee_handle).toBe('term_resumed')
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reopen).not.toHaveBeenCalled()
    expect(sendPrompt).not.toHaveBeenCalled()
    expect(db!.getWorkerDispatch(reboot)?.stage).toBe('restart_offered')
    expect(db!.getWorkerDispatch(crash)?.stage).toBe('restart_offered')
  })

  it('binds a pane whose agent reported its conversation before its new process registered', async () => {
    const dispatchId = lostWorker('resting')
    let reported: string[] = []
    const { resume } = owner({ paneSessions: () => reported })
    resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())
    // Its hook named the conversation once; only the new process registering is left to see.
    reported = ['thread-1']
    resume.recheckHeldPanes()
    await vi.waitFor(() =>
      expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_resumed')
    )
    // An agent that reported before the hold began is bound by the hold itself.
    const early = lostWorker('resting', 1)
    expect(resume.holdInPlace(early, 'tab_lost:leaf_lost1', 'pty-lost:old', vi.fn())).toBe(true)
    await vi.waitFor(() => expect(resume.isHeld(early)).toBe(false))
    expect(db!.getDispatchContextById(early)?.assignee_handle).toBe('term_resumed')
  })

  it('reopens the conversations a restart took three at a time', async () => {
    const ids = [0, 1, 2, 3].map((index) => lostWorker('resting', index))
    const answers: ((terminal: null) => void)[] = []
    const reopen = vi.fn(() => new Promise<null>((resolve) => answers.push(resolve)))
    const { resume } = owner({ reopen })
    for (const dispatchId of ids) {
      resume.holdForReopen(dispatchId, vi.fn())
    }
    resume.settleStartup()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reopen).toHaveBeenCalledTimes(3)
    answers[0]!(null)
    await vi.waitFor(() => expect(reopen).toHaveBeenCalledTimes(4))
  })

  it('answers a repeat Resume with the first one’s outcome while its conversation reopens', async () => {
    const dispatchId = lostWorker('resting')
    let answer: (terminal: null) => void = () => {}
    const reopen = vi.fn(() => new Promise<null>((resolve) => (answer = resolve)))
    const { resume } = owner({ reopen, resumeWorkOnRestart: false })
    resume.holdForReopen(dispatchId, vi.fn())
    const first = resume.resumeOffered(dispatchId, vi.fn())
    const repeated = resume.resumeOffered(dispatchId, vi.fn())
    await vi.waitFor(() => expect(reopen).toHaveBeenCalledTimes(1))
    answer(null)
    expect(await first).toBe(false)
    expect(await repeated).toBe(false)
  })

  it('never binds a worker a person dismissed while its pane was starting again', async () => {
    const dispatchId = lostWorker('working')
    const { resume } = owner({ resumeWorkOnRestart: false })
    const offers = new TerminalWorkerRestartOffers({ getDb: () => db!, resume, failLost: vi.fn() })
    resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())
    expect(offers.dismiss([dispatchId])).toBe(1)
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(db!.getDispatchContextById(dispatchId)?.assignee_handle).toBe('term_lost')
  })

  it('asks a worker resumed in place to continue once its agent comes up', async () => {
    const dispatchId = lostWorker('working')
    const waitForAgentReady = vi.fn<() => Promise<boolean>>()
    waitForAgentReady.mockResolvedValueOnce(false).mockResolvedValue(true)
    const { resume, sendPrompt } = owner({
      waitForAgentReady,
      setTimer: (run, delayMs) => {
        const timer = setTimeout(run, delayMs)
        return { cancel: () => clearTimeout(timer) }
      }
    })
    resume.holdInPlace(dispatchId, 'tab_lost:leaf_lost', 'pty-lost:old', vi.fn())
    resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
    await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledTimes(1), { timeout: 5_000 })
    expect(waitForAgentReady).toHaveBeenCalledTimes(2)
  })
})

it.each(['mismatch', 'revocation'] as const)(
  'closes a cold restart on %s before sending a prompt',
  async (reason) => {
    const id = lostWorker('working')
    const closeTerminal = vi.fn(async () => undefined)
    const fail = vi.fn()
    const { resume, sendPrompt } = owner({
      closeTerminal,
      mode: reason === 'mismatch' ? 'full-access' : 'ask',
      waitForAgentReady: async () => {
        if (reason === 'revocation') {
          db!.db
            .prepare("UPDATE dispatch_contexts SET capability_revoked_at='revoked' WHERE id=?")
            .run(id)
        }
        return true
      }
    })
    expect(resume.holdForReopen(id, fail)).toBe(true)
    resume.settleStartup()
    await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce())
    expect(closeTerminal).toHaveBeenCalledWith('term_resumed')
    expect(sendPrompt).not.toHaveBeenCalled()
    expect(db!.getDispatchContextById(id)?.assignee_handle).toBe('term_lost')
  }
)

it('resumes a Full Codex launch with its saved thread policy on a cold restart', async () => {
  const id = lostWorker('working')
  db!.db
    .prepare(
      "UPDATE worker_terminal_resources SET resume_session=json_set(resume_session,'$.launchConfig.workerPermission','full-access','$.launchConfig.agentArgs',?) WHERE owner_dispatch_id=?"
    )
    .run(agentPermissionArgs('codex', 'full-access'), id)
  const { resume, sendPrompt } = owner({ mode: 'saved-thread' })
  expect(resume.holdForReopen(id, vi.fn())).toBe(true)
  resume.settleStartup()
  await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalledOnce())
})

it.each(['explicit', 'fresh'] as const)(
  'makes a legacy offer %s according to its recorded preset',
  async (recovery) => {
    const id = lostWorker('working')
    const field = recovery === 'explicit' ? '$.launchConfig.workerPermission' : '$.launchConfig'
    db!.db
      .prepare(
        'UPDATE worker_terminal_resources SET resume_session=json_remove(resume_session,?) WHERE owner_dispatch_id=?'
      )
      .run(field, id)
    const reopen = vi.fn(async () => ({ handle: 'term_resumed' }))
    const { resume, sendPrompt } = owner({ reopen })
    const offers = new TerminalWorkerRestartOffers({ getDb: () => db!, resume, failLost: vi.fn() })
    expect(resume.holdForReopen(id, vi.fn())).toBe(true)
    resume.settleStartup()
    expect(offers.list()).toMatchObject([{ sessionId: id, workerRecovery: recovery }])
    expect(reopen).not.toHaveBeenCalled()
    const allowed = recovery === 'explicit'
    expect(await offers.continue([id])).toEqual([
      { sessionId: id, outcome: allowed ? 'continued' : 'refused' }
    ])
    expect(sendPrompt).toHaveBeenCalledTimes(allowed ? 1 : 0)
    expect(reopen).toHaveBeenCalledTimes(allowed ? 1 : 0)
    if (!allowed) {
      expect(offers.dismiss([id])).toBe(1)
    }
  }
)

it.each([
  "starter_person='account:other'",
  "creator_turn_source='connector',acts_for=NULL",
  "capability_revoked_at='revoked'",
  "creator_knotport_session_id='bot-group-member-x-confined-a'",
  `acts_for='[{"kind":"owner"},{"kind":"unknown"}]'`
])('does not offer a worker without custody (%s)', (change) => {
  const id = lostWorker('working')
  db!.db.prepare(`UPDATE dispatch_contexts SET ${change} WHERE id=?`).run(id)
  const { resume } = owner({ resumeWorkOnRestart: false })
  expect(resume.holdForReopen(id, vi.fn())).toBe(false)
  expect(resume.holdInPlace(id, 'tab_lost:leaf_lost', null, vi.fn())).toBe(false)
})

it('refuses a different live permission when the in-place agent reports and closes it once', async () => {
  const id = lostWorker('working')
  const closeTerminal = vi.fn(async () => undefined)
  const { resume, sendPrompt } = owner({ mode: 'full-access', closeTerminal })
  const fail = vi.fn()
  expect(resume.holdInPlace(id, 'tab_lost:leaf_lost', 'old', fail)).toBe(true)
  resume.observePaneAgents([{ paneKey: 'tab_lost:leaf_lost', sessionId: 'thread-1' }])
  await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce())
  expect(closeTerminal).toHaveBeenCalledExactlyOnceWith('term_resumed')
  expect(sendPrompt).not.toHaveBeenCalled()
})

it('does not bind or close a replacement that appears during cold readiness with identical flags', async () => {
  const id = lostWorker('working')
  let process = 'spawned'
  const fail = vi.fn()
  const closeTerminal = vi.fn(async () => undefined)
  const { resume, sendPrompt } = owner({
    incarnation: () => process,
    closeTerminal,
    waitForAgentReady: async () => {
      process = 'replacement'
      return true
    }
  })
  expect(resume.holdForReopen(id, fail)).toBe(true)
  resume.settleStartup()
  await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce())
  expect(db!.getDispatchContextById(id)?.assignee_handle).toBe('term_lost')
  expect(sendPrompt).not.toHaveBeenCalled()
  expect(closeTerminal).not.toHaveBeenCalled()
})

it.each([
  'downgrade',
  'replacement',
  'revocation',
  'downgrade during readiness',
  'replacement during readiness',
  'changed launch during readiness'
] as const)('rechecks a verified in-place Full pane after %s', async (change) => {
  const id = lostWorker('working')
  const database = db!
  const tab = {
    parentTabId: 'tab_lost',
    leafId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    terminal: 'term_resumed'
  }
  const paneKey = `${tab.parentTabId}:${tab.leafId}`
  database.db
    .prepare(
      "UPDATE dispatch_contexts SET creator_knotport_session_id='parent',assignee_pane_key=? WHERE id=?"
    )
    .run(paneKey, id)
  database.db
    .prepare(
      "UPDATE worker_terminal_resources SET pane_key=?,resume_session=json_set(resume_session,'$.agent','claude','$.launchConfig.workerPermission','full-access','$.launchConfig.agentArgs',?) WHERE owner_dispatch_id=?"
    )
    .run(paneKey, agentPermissionArgs('claude', 'full-access'), id)
  const session = readWorkerResumeSession(database.getWorkerTerminalResourceByOwner(id))!
  let process = 'spawned'
  let permissionMode = 'full-access'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only local creator identity and live permission reads are used.
  setStructuredAgentSessionHost({
    deps: {
      agents: { definition: () => ({}) },
      adapter: {},
      store: {
        getRecord: () => ({
          sessionId: 'parent',
          provider: 'claude',
          permissionMode,
          location: { executionHostId: 'local', wslDistro: null }
        })
      }
    },
    reads: { childLaunchPermissionMode: () => permissionMode }
  } as never)
  try {
    const closeTerminal = vi.fn(async () => undefined)
    const fail = vi.fn()
    let launch: 'ask' | 'full-access' = 'full-access'
    const ready = vi.fn(async () => {
      if (change === 'downgrade during readiness') {
        permissionMode = 'ask'
      }
      if (change === 'replacement during readiness') {
        process = 'another'
      }
      if (change === 'changed launch during readiness') {
        launch = 'ask'
      }
      return true
    })
    const { resume, sendPrompt } = owner({
      agent: 'claude',
      get mode() {
        return launch
      },
      paneKey,
      incarnation: () => process,
      waitForAgentReady: ready,
      closeTerminal
    })
    expect(resume.holdInPlace(id, paneKey, 'old', fail)).toBe(true)
    await resume.checkRestoredPane(
      {
        db: database,
        dispatchId: id,
        kind: 'restart',
        signal: new AbortController().signal,
        session
      },
      paneKey,
      tab
    )
    if (change === 'downgrade') {
      permissionMode = 'ask'
    }
    if (change === 'replacement') {
      process = 'another'
    }
    if (change === 'revocation') {
      database.db
        .prepare("UPDATE dispatch_contexts SET capability_revoked_at='revoked' WHERE id=?")
        .run(id)
    }
    resume.observePaneAgents([{ paneKey, sessionId: session.providerSession.id }])
    if (change.endsWith('during readiness')) {
      expect(ready).toHaveBeenCalledOnce()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(database.getDispatchContextById(id)?.assignee_handle).toBe(tab.terminal)
      expect(sendPrompt).not.toHaveBeenCalled()
      expect(closeTerminal).not.toHaveBeenCalled()
      return
    }
    await vi.waitFor(() => expect(fail).toHaveBeenCalledOnce())
    expect(database.getDispatchContextById(id)?.assignee_handle).toBe('term_lost')
    expect(sendPrompt).not.toHaveBeenCalled()
    expect(closeTerminal).toHaveBeenCalledTimes(change === 'replacement' ? 0 : 1)
  } finally {
    setStructuredAgentSessionHost(null)
  }
})

it.each([
  'during creation',
  'after pinning',
  'replacement after pinning',
  'replacement during creation',
  'reattached',
  'adopted',
  'user owned'
] as const)(
  'dismissal closes only a freshly spawned matching worker once (%s)',
  async (scenario) => {
    const id = lostWorker('working')
    const database = db!
    const worktreeId = 'repo::/tmp/repo'
    const tab = {
      parentTabId: 'tab_lost',
      leafId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      terminal: 'term_resumed',
      ptyId: 'pty-new'
    }
    const paneKey = `${tab.parentTabId}:${tab.leafId}`
    database.db
      .prepare('UPDATE worker_terminal_resources SET pane_key=? WHERE owner_dispatch_id=?')
      .run(paneKey, id)
    const session = readWorkerResumeSession(database.getWorkerTerminalResourceByOwner(id))!
    let incarnation = 'pty-new:original'
    const closeTerminal = vi.fn(async () => undefined)
    const { resume, sendPrompt } = owner({
      resumeWorkOnRestart: false,
      paneKey,
      incarnation: () => incarnation,
      closeTerminal
    })
    const offers = new TerminalWorkerRestartOffers({
      getDb: () => database,
      resume,
      failLost: vi.fn()
    })
    expect(resume.holdInPlace(id, paneKey, 'old', vi.fn())).toBe(true)
    const worker = await resume.paneCustody(paneKey, worktreeId, {
      ...session,
      agent: 'codex',
      origin: 'live',
      worktreeId,
      paneKey,
      prompt: '',
      state: 'done',
      capturedAt: 1,
      updatedAt: 1
    })
    const result: RuntimeTerminalCreate = {
      handle: tab.terminal,
      ptyId: tab.ptyId,
      incarnationId: 'original',
      worktreeId,
      paneKey,
      title: null,
      ...(scenario === 'reattached' ? { isReattach: true as const } : {}),
      ...(scenario === 'adopted' ? { agentSessionDisposition: 'adopted' as const } : {})
    }
    const during = scenario.includes('during creation') || scenario === 'user owned'
    const dismiss = () => expect(offers.dismiss([id])).toBe(1)
    const host = Object.assign(Object.create(KnotportRuntimeService.prototype), {
      terminalWorkerRestartResume: resume,
      resolvePaneOwnedResumeStartup: async () => ({
        worker,
        resumeClaim: { bind: vi.fn(), settleFailure: vi.fn() }
      }),
      createRuntimeOwnedMobileSessionTerminal: async (
        _id: string,
        _active: boolean,
        _after: unknown,
        opts: { onPtyCreated: (id: string, result: RuntimeTerminalCreate) => void }
      ) => {
        if (during) {
          dismiss()
        }
        if (scenario === 'replacement during creation') {
          incarnation = 'pty-new:replacement'
        }
        if (scenario === 'user owned') {
          database.db
            .prepare(
              "UPDATE worker_terminal_resources SET ownership_state='user_owned' WHERE owner_dispatch_id=?"
            )
            .run(id)
        }
        opts.onPtyCreated(tab.ptyId, result)
        return { tab }
      }
    })
    const creating = host.materializePendingMobileSessionTerminal(worktreeId, tab, {
      sessionId: 'resume'
    })
    if (during) {
      await expect(creating).rejects.toThrow('worker_pane_changed')
    } else {
      await creating
      if (scenario === 'replacement after pinning') {
        incarnation = 'pty-new:replacement'
      }
      dismiss()
    }
    resume.observePaneAgents([{ paneKey, sessionId: session.providerSession.id }])
    resume.forget(id)
    expect(database.getDispatchContextById(id)?.assignee_handle).toBe('term_lost')
    expect(sendPrompt).not.toHaveBeenCalled()
    if (scenario === 'during creation' || scenario === 'after pinning') {
      expect(closeTerminal).toHaveBeenCalledExactlyOnceWith(tab.terminal)
    } else {
      expect(closeTerminal).not.toHaveBeenCalled()
    }
  }
)
