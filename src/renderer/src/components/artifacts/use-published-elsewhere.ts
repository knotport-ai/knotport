// The HTML artifacts and Skill packages this account has shared, shown read-only in My published.
// Each list loads on its own; one failing leaves the other, and the tab says what is missing.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  ArtifactCloudOperation,
  ArtifactListItem,
  ArtifactListPage
} from '../../../../shared/artifacts/artifacts'
import type {
  SkillCloudOperation,
  SkillCloudOwnedShare
} from '../../../../shared/skills/sharing/skill-cloud-contract'

export type ListArtifacts = () => Promise<ArtifactCloudOperation<ArtifactListPage>>
export type ListSkillShares = () => Promise<SkillCloudOperation<SkillCloudOwnedShare[]>>

export const listArtifactsDefault: ListArtifacts = () =>
  callRuntimeRpc<ArtifactCloudOperation<ArtifactListPage>>({ kind: 'local' }, 'artifacts.list', {})

/** Without the desktop Skills bridge (the web client) there are no Skill shares to list. */
export const listSkillSharesDefault: ListSkillShares = async () =>
  window.api?.skills?.listOwnedShares
    ? window.api.skills.listOwnedShares()
    : { status: 'ok', value: [] }

export function usePublishedElsewhere({
  signedIn,
  refreshSignal,
  listArtifacts = listArtifactsDefault,
  listSkillShares = listSkillSharesDefault
}: {
  signedIn: boolean
  refreshSignal: number
  listArtifacts?: ListArtifacts
  listSkillShares?: ListSkillShares
}): {
  artifacts: readonly ArtifactListItem[]
  skillShares: readonly SkillCloudOwnedShare[]
  error: string | null
} {
  const t = useTranslate()
  const [artifacts, setArtifacts] = useState<readonly ArtifactListItem[]>([])
  const [skillShares, setSkillShares] = useState<readonly SkillCloudOwnedShare[]>([])
  const [failed, setFailed] = useState<{ artifacts: boolean; skills: boolean }>({
    artifacts: false,
    skills: false
  })

  // Only the newest load may set state, so a slow answer for a signed-out account never lands.
  const sequence = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const current = ++sequence.current
    if (!signedIn) {
      setArtifacts([])
      setSkillShares([])
      setFailed({ artifacts: false, skills: false })
      return
    }
    // A loader that throws instead of rejecting still lands in `allSettled`.
    const [artifactResult, skillResult] = await Promise.allSettled([
      Promise.resolve().then(listArtifacts),
      Promise.resolve().then(listSkillShares)
    ])
    if (current !== sequence.current) {
      return
    }
    const artifactPage =
      artifactResult.status === 'fulfilled' && artifactResult.value.status === 'ok'
        ? artifactResult.value.value
        : null
    const skillList =
      skillResult.status === 'fulfilled' && skillResult.value.status === 'ok'
        ? skillResult.value.value
        : null
    setArtifacts(artifactPage?.artifacts ?? [])
    setSkillShares(skillList ?? [])
    setFailed({ artifacts: artifactPage === null, skills: skillList === null })
  }, [listArtifacts, listSkillShares, signedIn])

  useEffect(() => {
    void load()
    return () => {
      sequence.current += 1
    }
  }, [load, refreshSignal])

  const error =
    failed.artifacts && failed.skills
      ? t(
          'artifacts.network.elsewhereBothFailed',
          "Couldn't load your shared artifacts and Skills."
        )
      : failed.artifacts
        ? t('artifacts.network.elsewhereArtifactsFailed', "Couldn't load your shared artifacts.")
        : failed.skills
          ? t('artifacts.network.elsewhereSkillsFailed', "Couldn't load your shared Skills.")
          : null
  return { artifacts, skillShares, error }
}
