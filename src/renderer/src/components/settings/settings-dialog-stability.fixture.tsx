// Settings dialogs that check, work or fail while they are open. Each answer they wait for is sent by
// name, as a `fixture-answer` event. tests/component-fixtures/settings-slide-stability.spec.ts sends them
// and requires that the title and the buttons hold their places.
import { useEffect, useState } from 'react'
import { defineFixture, type ComponentFixture } from '../../component-fixtures/component-fixture'
import type {
  AccountDeletionPreview,
  AccountDeletionPreviewResult,
  AccountDeletionStartResult
} from '../../../../shared/knotport-profiles/account-deletion'
import type { KnotportdManagedStaleLockReclaimResult } from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import type {
  RemoteServerUpdateEntry,
  RemoteServerUpdatePhase
} from '../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import { useAppStore } from '@/store'
import { DeleteAccountDialog } from './advanced/account-deletion/DeleteAccountDialog'
import { RuntimeInstallServerDialog } from './runtime-environments/managed-servers/runtime-install-server-dialog'
import { RemoteServerUpdateDialog } from './runtime-environments/updates/RemoteServerUpdateDialog'
import { FIXTURE_TIME, stubApi } from './settings-async-page-fixtures'
import { SshHostRecoverServerDialog } from './ssh/server-actions/SshHostRecoverServerAction'

const noop = (): void => {}

/** Resolves with the next answer the test sends that is one of these. */
function nextAnswer<Answer>(answers: Record<string, Answer | Error>): () => Promise<Answer> {
  return () =>
    new Promise((resolve, reject) => {
      const onAnswer = (event: Event): void => {
        const answer = event instanceof CustomEvent ? answers[String(event.detail)] : undefined
        if (answer === undefined) {
          return
        }
        window.removeEventListener('fixture-answer', onAnswer)
        if (answer instanceof Error) {
          reject(answer)
        } else {
          resolve(answer)
        }
      }
      window.addEventListener('fixture-answer', onAnswer)
    })
}

/** Calls `onAnswer` with the name of every answer the test sends. */
function useAnswers(onAnswer: (answer: string) => void): void {
  useEffect(() => {
    const listen = (event: Event): void => {
      if (event instanceof CustomEvent) {
        onAnswer(String(event.detail))
      }
    }
    window.addEventListener('fixture-answer', listen)
    return () => window.removeEventListener('fixture-answer', listen)
  }, [onAnswer])
}

const preview: AccountDeletionPreview = {
  email: 'ada@example.test',
  blocked: false,
  blockerReason: null,
  teams: []
}

export const deleteAccount = defineFixture({
  width: 640,
  store: {
    knotportProfileAuthStatus: {
      activeProfileId: 'local-default',
      configured: true,
      state: 'connected',
      persistence: 'encrypted',
      cloud: {
        cloudProfileId: 'profile',
        userId: 'ada',
        email: preview.email,
        displayName: 'Ada',
        linkedAt: FIXTURE_TIME
      }
    }
  },
  setup: () =>
    stubApi('knotportProfiles', {
      accountDeletionPreview: nextAnswer<AccountDeletionPreviewResult>({
        ready: { status: 'ok', preview },
        blocked: {
          status: 'ok',
          preview: {
            ...preview,
            blocked: true,
            blockerReason: 'team',
            teams: [{ name: 'Harbor', role: 'owner' }]
          }
        },
        unreachable: new Error('offline')
      }),
      accountDeletionStart: nextAnswer<AccountDeletionStartResult>({
        refused: { status: 'failed', error: 'upstream_error', errorCode: 'upstream_error' },
        unknown: { status: 'failed', error: 'network_timeout', errorCode: 'unknown_outcome' }
      })
    }),
  render: () => <DeleteAccountDialog open onOpenChange={noop} />
})

const eligible: KnotportdManagedStaleLockReclaimResult = {
  status: 'eligible',
  message: 'The lock was written before this host last restarted.',
  lockPath: '/home/dev/.knotport/knotportd.lock',
  evidence: {
    pid: 4182,
    host: 'devbox',
    bootId: '6f1c2e0a-9b7d-4c3e-8a51-2d0f6b9e7c14',
    currentBootId: 'b83e5d27-1f4a-4a0c-9e62-7c5d3b1a0f98',
    ageMinutes: 190,
    nonce: 'nonce-1'
  }
}

export const recoverServer = defineFixture({
  width: 640,
  setup: () => {
    Object.assign(window.api.runtimeEnvironments, {
      managedKnotportd: {
        reclaimStaleLock: nextAnswer<KnotportdManagedStaleLockReclaimResult>({
          eligible,
          dropped: new Error('devbox closed the connection before the lock was cleared.')
        })
      }
    })
  },
  render: () => (
    <SshHostRecoverServerDialog
      status={{
        kind: 'managed',
        environmentId: 'env-devbox',
        serving: {
          state: 'unverifiable',
          detail: 'Run `/opt/bun /slot/knotportd.js --reclaim-stale-lock` on the machine it ran on.'
        }
      }}
      open
      onOpenChange={noop}
      onChanged={noop}
    />
  )
})

function server(
  name: string,
  phase: RemoteServerUpdatePhase,
  rest?: Partial<RemoteServerUpdateEntry>
): [string, RemoteServerUpdateEntry] {
  return [
    name,
    {
      environmentId: name,
      name,
      phase,
      currentVersion: '2.3.0',
      targetVersion: '2.4.0',
      progress: null,
      runtimeId: null,
      liveTabCount: 0,
      liveLeafCount: 0,
      support: null,
      error: null,
      ...rest
    }
  ]
}

/** What two servers go through from the first check to a failed update. */
const UPDATE_STEPS: Record<string, [string, RemoteServerUpdateEntry][]> = {
  checking: [server('harbor', 'checking'), server('quarry', 'checking')],
  available: [
    server('harbor', 'available', { liveTabCount: 2, liveLeafCount: 3 }),
    server('quarry', 'available')
  ],
  downloading: [server('harbor', 'downloading', { progress: 9 }), server('quarry', 'queued')],
  almost: [server('harbor', 'downloading', { progress: 100 }), server('quarry', 'queued')],
  failed: [
    server('harbor', 'failed', { error: 'The server ran out of disk space.' }),
    server('quarry', 'updated')
  ],
  current: [server('harbor', 'updated'), server('quarry', 'current')],
  many: Array.from({ length: 20 }, (_, index) =>
    server(`harbor-${index + 1}`, 'available', { liveTabCount: 1, liveLeafCount: 1 })
  )
}

function showUpdateStep(step: string): void {
  if (!(step in UPDATE_STEPS)) {
    return
  }
  useAppStore.setState({
    remoteServerUpdates: new Map(UPDATE_STEPS[step]),
    remoteServerUpdatesChecking: step === 'checking',
    remoteServerUpdatesRunning: step === 'downloading' || step === 'almost'
  })
}

function ServerUpdateScene(): React.JSX.Element {
  useAnswers(showUpdateStep)
  return <RemoteServerUpdateDialog />
}

export const serverUpdate: ComponentFixture = defineFixture({
  width: 760,
  setup: () => {
    useAppStore.setState({
      remoteServerUpdateDialogOpen: true,
      refreshRemoteServerUpdates: async () => undefined
    })
    showUpdateStep('checking')
  },
  render: () => <ServerUpdateScene />
})

function InstallServerScene(): React.JSX.Element | null {
  const [loadFailed, setLoadFailed] = useState(false)
  useAnswers((answer) => setLoadFailed(answer === 'load-failed'))
  const api = window.api.runtimeEnvironments.managedKnotportd
  return api ? (
    <RuntimeInstallServerDialog
      open
      api={api}
      emptyTargets={[]}
      loadFailed={loadFailed}
      onOpenChange={noop}
      onDeployed={noop}
    />
  ) : null
}

export const installServer: ComponentFixture = defineFixture({
  width: 640,
  setup: () => {
    Object.assign(window.api.runtimeEnvironments, { managedKnotportd: {} })
  },
  render: () => <InstallServerScene />
})
