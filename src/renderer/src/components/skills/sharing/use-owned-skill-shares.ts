import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { SkillCloudOwnedShare } from '../../../../../shared/skills/sharing/skill-cloud-contract'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { useKnotportProfileAuthStatusRefresh } from '@/components/knotport-profiles/use-knotport-profile-auth-status-refresh'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

type Inventory = {
  scope: string
  shares: SkillCloudOwnedShare[]
  error?: { message: string; detail?: string; unsupported?: boolean }
  signIn?: boolean
}

export type OwnedSkillShares = ReturnType<typeof useOwnedSkillShares>

export function useOwnedSkillShares() {
  const t = useTranslate()
  useKnotportProfileAuthStatusRefresh()
  const auth = useAppStore((state) => state.knotportProfileAuthStatus)
  const [revision, setRevision] = useState(0)
  const web = isWebClientLocation()
  const setupMessage = auth?.state === 'unconfigured' ? auth.setupMessage : undefined
  const signedOut = auth?.state === 'local' || auth?.state === 'reconnect-required'
  const scope = JSON.stringify([
    auth?.state,
    auth?.activeProfileId,
    auth?.cloud?.userId,
    auth?.cloud?.cloudProfileId,
    auth?.cloud?.activeOrgId
  ])
  const [result, setResult] = useState<Inventory | null>(null)
  const [busyShareId, setBusyShareId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const generation = useRef(0)
  const load = useCallback(async () => {
    const current = ++generation.current
    setBusyShareId(null)
    if (web || signedOut || setupMessage) {
      setResult(null)
      setLoading(false)
      return
    }
    setLoading(true)
    const next: Inventory = { scope, shares: [] }
    try {
      const operation = await window.api.skills.listOwnedShares()
      if (operation.status === 'ok') {
        next.shares = operation.value
      } else if (operation.status === 'reconnect-required') {
        next.signIn = true
      } else {
        next.error = { message: operation.message }
      }
    } catch (cause) {
      const detail = readIpcErrorDetail(cause)
      // Electron preserves the error message across invoke, but drops the statusCode field.
      const unsupported = detail?.startsWith('HTTP 404 (') === true
      next.error = {
        message: unsupported
          ? t(
              'auto.components.skills.SkillSharedLinksView.unsupported',
              'Skill share links are not available on this server yet.'
            )
          : t(
              'auto.components.skills.SkillSharedLinksView.loadFailed',
              'Could not load shared links.'
            ),
        detail,
        unsupported
      }
    }
    if (generation.current === current) {
      setResult(next)
      setLoading(false)
    }
  }, [scope, signedOut, web, setupMessage, t])

  useEffect(() => {
    void load()
    return () => {
      generation.current += 1
    }
  }, [load, revision])

  const revoke = async (share: SkillCloudOwnedShare): Promise<void> => {
    const current = generation.current
    setBusyShareId(share.id)
    try {
      const operation = await window.api.skills.revokeShare(share.id)
      if (generation.current !== current) {
        return
      }
      if (operation.status !== 'ok') {
        setResult(
          operation.status === 'reconnect-required'
            ? { scope, shares: [], signIn: true }
            : { scope, shares: [], error: { message: operation.message } }
        )
        return
      }
      setResult(
        (previous) =>
          previous && { ...previous, shares: previous.shares.filter((s) => s.id !== share.id) }
      )
      toast.success(t('auto.components.settings.shareSkills.linkRevoked', 'Link revoked'))
    } catch (cause) {
      if (generation.current === current) {
        setResult(
          (previous) =>
            previous && {
              ...previous,
              error: {
                message: t(
                  'auto.components.settings.shareSkills.revokeFailed',
                  'Knotport could not revoke this link.'
                ),
                detail: readIpcErrorDetail(cause)
              }
            }
        )
      }
    } finally {
      if (generation.current === current) {
        setBusyShareId(null)
      }
    }
  }
  const inventory = result?.scope === scope ? result : null
  return {
    shares: inventory?.shares ?? [],
    countKnown: Boolean(inventory && !loading && !inventory.error && !inventory.signIn),
    error: inventory?.error,
    loading: !web && !signedOut && !setupMessage && (!inventory || loading),
    signIn: signedOut || inventory?.signIn,
    web,
    setupMessage,
    busyShareId,
    refresh: () => setRevision((value) => value + 1),
    revoke
  }
}
