import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { KnotportdManagedPendingMigrationRow } from '../../../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import {
  getKnotportdSshDeployment,
  type PublicKnownRuntimeEnvironment
} from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import type { ManagedKnotportdPreloadApi } from '../../../../../../preload/api/runtime/managed-knotportd-api'
import { useMountedRef } from '@/hooks/useMountedRef'
import { getManagedKnotportdApi } from '@/runtime/hosts/installation/managed-knotportd-api-availability'
import { managedServerOutcomeLabel } from './managed-server-copy'

export type ManagedServerCatalog = {
  /** Absent in the web client, which can't reach SSH hosts. */
  api: ManagedKnotportdPreloadApi | undefined
  targets: SshTarget[]
  /** SSH hosts that don't already run, or move to, a managed server. */
  emptyTargets: SshTarget[]
  pending: KnotportdManagedPendingMigrationRow[]
  /**
   * Whether the SSH hosts and unfinished moves are known: not from mount until a read answers, and not
   * again after a refusal. Without the managed API there are none to know, so they are known.
   */
  known: boolean
  loadFailed: boolean
  resumingId: string | null
  /** Reads both lists again. Never rejects: a refusal is logged and lands in `loadFailed`. */
  reload: () => Promise<void>
  /** Reads both lists again after a failure: busy until both have answered, and a second run while one
   *  is out joins it. */
  reread: { busy: boolean; run: () => Promise<void> }
  resume: (row: KnotportdManagedPendingMigrationRow) => Promise<void>
}

export function useManagedServerCatalog(
  environments: PublicKnownRuntimeEnvironment[],
  onChanged: () => void
): ManagedServerCatalog {
  const api = getManagedKnotportdApi()
  const mountedRef = useMountedRef()
  const [targets, setTargets] = useState<SshTarget[]>([])
  const [pending, setPending] = useState<KnotportdManagedPendingMigrationRow[]>([])
  const [resumingId, setResumingId] = useState<string | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [answered, setAnswered] = useState(false)
  const [rereading, setRereading] = useState(false)
  const rereadRef = useRef<Promise<void> | null>(null)
  // The first read, Try again and every caller's reload each count; only the newest one speaks, to the
  // screen and to the log.
  const latestRead = useRef(0)
  // A failing read is logged once, and again only after a read has answered in between.
  const failureLoggedRef = useRef(false)
  const answer = useCallback(
    (
      read: number,
      lists: { targets: SshTarget[]; pending: KnotportdManagedPendingMigrationRow[] }
    ) => {
      if (read !== latestRead.current) {
        return
      }
      failureLoggedRef.current = false
      if (mountedRef.current) {
        setTargets(lists.targets)
        setPending(lists.pending)
        setLoadFailed(false)
        setAnswered(true)
      }
    },
    [mountedRef]
  )
  const refuse = useCallback(
    (read: number, error: unknown) => {
      if (read !== latestRead.current) {
        return
      }
      if (!failureLoggedRef.current) {
        failureLoggedRef.current = true
        console.warn('[managed-servers] SSH hosts and unfinished moves failed to load', error)
      }
      if (mountedRef.current) {
        setLoadFailed(true)
        setAnswered(false)
      }
    },
    [mountedRef]
  )

  const reload = useCallback(async () => {
    if (!api) {
      return
    }
    const read = ++latestRead.current
    try {
      const [nextTargets, nextPending] = await Promise.all([
        window.api.ssh.listTargets(),
        api.listPendingMigrations()
      ])
      answer(read, { targets: nextTargets, pending: nextPending })
    } catch (error) {
      // A refused refresh says so too, with the lists it last read still in place.
      refuse(read, error)
    }
  }, [answer, api, refuse])

  useEffect(() => {
    void reload()
  }, [reload])

  // Unlike reload, which gives up as soon as one list fails, this waits for both before it settles,
  // so a Try again stays busy for as long as either read is still out.
  const runReread = useCallback((): Promise<void> => {
    if (!api) {
      return Promise.resolve()
    }
    if (rereadRef.current) {
      return rereadRef.current
    }
    setRereading(true)
    const latest = ++latestRead.current
    const read = Promise.allSettled([window.api.ssh.listTargets(), api.listPendingMigrations()])
      .then(([nextTargets, nextPending]) => {
        if (nextTargets.status === 'rejected') {
          refuse(latest, nextTargets.reason)
        } else if (nextPending.status === 'rejected') {
          refuse(latest, nextPending.reason)
        } else {
          answer(latest, { targets: nextTargets.value, pending: nextPending.value })
        }
      })
      .finally(() => {
        rereadRef.current = null
        if (mountedRef.current) {
          setRereading(false)
        }
      })
    rereadRef.current = read
    return read
  }, [answer, api, mountedRef, refuse])

  // Running or migrating servers already occupy the host.
  const busyTargetIds = new Set([
    ...environments.map((environment) => getKnotportdSshDeployment(environment)?.sshTargetId),
    ...pending.map((row) => row.sshTargetId)
  ])
  const emptyTargets = targets.filter(
    (target) => !target.knotportdFence && !busyTargetIds.has(target.id)
  )

  const resume = async (row: KnotportdManagedPendingMigrationRow): Promise<void> => {
    if (!api || resumingId) {
      return
    }
    setResumingId(row.migrationId)
    try {
      const result = await api.convertSshHost({ sshTargetId: row.sshTargetId, name: row.name })
      if (result.outcome !== 'converted') {
        toast.message(managedServerOutcomeLabel(result))
      }
      onChanged()
      await reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      if (mountedRef.current) {
        setResumingId(null)
      }
    }
  }

  return {
    api,
    targets,
    emptyTargets,
    pending,
    known: !api || answered,
    loadFailed,
    resumingId,
    reload,
    reread: { busy: rereading, run: runReread },
    resume
  }
}
