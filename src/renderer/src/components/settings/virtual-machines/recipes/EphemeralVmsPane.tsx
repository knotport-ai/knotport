import { ArrowRight, Bot, Check, Copy, RefreshCw, Server } from 'lucide-react'
import { useUserManagedRepos } from '@/store/repos/user-managed-repos'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { useLoadFailureToast } from '@/hooks/use-load-failure-toast'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store/index'
import { Button } from '../../../ui/button'
import { EmptyState } from '../../../ui/EmptyState'
import { SkeletonText } from '../../../ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { AgentSkillSetupPanel } from '../../../skills/setup/AgentSkillSetupPanel'
import { useRememberedRowCount } from '../../section-layout/use-remembered-row-count'
import { EphemeralVmRecipeRow, EphemeralVmRecipeRowSkeleton } from './EphemeralVmRecipeRow'
import { useTranslate } from '@/i18n/use-translate'
import { EPHEMERAL_VMS_SKILL_NAME } from '@/lib/skills/installation/agent-feature-skill-names'
import {
  GLOBAL_AGENT_SKILL_SOURCE_KINDS,
  useInstalledAgentSkill
} from '@/hooks/skills/discovery/useInstalledAgentSkills'
import { useActiveProjectSkillRuntime } from '@/hooks/skills/runtime/useActiveProjectSkillRuntime'
import {
  launchEnvironmentSetupAgent,
  pickEnvironmentSetupRepo
} from '@/lib/agent-session/launch/environment-setup-agent-launch'

type RecipeCatalogEntry = Awaited<
  ReturnType<typeof window.api.ephemeralVm.listRecipeCatalog>
>[number]

// Keep the nudge short; the skill owns provider choice, setup, authentication and validation.
const AGENT_PROMPT =
  'Use the knotport-per-workspace-env skill to set up a per-workspace environment for this repo.'

export const recipeCatalog = createAsyncCache<RecipeCatalogEntry[]>()
// The failed card is about as tall as two recipe rows; standing in for fewer, the failed row does.
const FAILED_CARD_MIN_RECIPES = 2
/** Names only, never what they hold. */
const credentialNames = createAsyncCache<string[]>()

export function EphemeralVmsPane(): React.JSX.Element {
  const t = useTranslate()
  const openModal = useAppStore((state) => state.openModal)
  const repos = useUserManagedRepos()
  const activeRepoId = useAppStore((state) => state.activeRepoId)
  const setupRepo = pickEnvironmentSetupRepo(repos, activeRepoId)
  const [agentLaunching, setAgentLaunching] = useState(false)
  const activeSkillRuntime = useActiveProjectSkillRuntime()
  const catalog = useCachedAsync(recipeCatalog, { host: 'local' }, () =>
    window.api.ephemeralVm.listRecipeCatalog()
  )
  // Nothing read yet and the read failed: the failed state below says so and offers Try again.
  const failedFirst = !catalog.loaded && catalog.error !== null
  useEffect(() => {
    if (catalog.error) {
      console.error('[ephemeral-vms] listRecipeCatalog failed', catalog.error)
    }
  }, [catalog.error])
  // With recipes on screen they stay, and a toast says the read failed in the person's words.
  useLoadFailureToast(catalog.loaded ? catalog.error : null, () =>
    t('emptyState.cloudVm.recipesLoadFailed', 'Couldn’t load Cloud VM recipes')
  )
  const { refresh } = catalog
  const isLoading = catalog.loading || catalog.refreshing
  // The warning is advisory; if the names can't be read the list still works without it.
  const { data: credentialEnvNames = null } = useCachedAsync(
    credentialNames,
    { host: 'local' },
    () => window.api.ephemeralVm.listCredentialEnvNames()
  )
  const [promptCopied, setPromptCopied] = useState(false)
  const mountedRef = useMountedRef()
  const promptResetTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (promptResetTimerRef.current !== null) {
        window.clearTimeout(promptResetTimerRef.current)
      }
    }
  }, [])

  const {
    installed: skillDetected,
    loading: skillLoading,
    error: skillError,
    refresh: refreshSkill
  } = useInstalledAgentSkill(EPHEMERAL_VMS_SKILL_NAME, {
    discoveryTarget: activeSkillRuntime.discoveryTarget,
    sourceKinds: GLOBAL_AGENT_SKILL_SOURCE_KINDS
  })

  useEffect(() => {
    if (!window.api.plugins?.onChanged) {
      return
    }
    return window.api.plugins.onChanged((event) => {
      if (event?.contentPacksChanged ?? true) {
        void refresh()
      }
    })
  }, [refresh])

  const openWorkspaceComposerForRecipe = (repoId: string, recipeId: string): void => {
    // The list can be from an earlier visit, and its project removed since.
    if (!useAppStore.getState().repos.some((repo) => repo.id === repoId)) {
      toast.error(t('settings.bots.skills.missing', 'This project is no longer in Knotport.'))
      void refresh()
      return
    }
    openModal('new-workspace-composer', {
      initialRepoId: repoId,
      initialEphemeralVmRecipeId: recipeId,
      telemetrySource: 'settings'
    })
  }

  const copyPrompt = async (): Promise<void> => {
    try {
      await window.api.ui.writeClipboardText(AGENT_PROMPT)
      useAppStore.getState().recordFeatureInteraction('ephemeral-vm-setup')
      if (!mountedRef.current) {
        return
      }
      setPromptCopied(true)
      if (promptResetTimerRef.current !== null) {
        window.clearTimeout(promptResetTimerRef.current)
      }
      promptResetTimerRef.current = window.setTimeout(() => {
        promptResetTimerRef.current = null
        setPromptCopied(false)
      }, 1500)
    } catch {
      toast.error(
        t('auto.components.settings.EphemeralVmsPane.copyError', 'Could not copy the prompt.')
      )
    }
  }

  const setUpWithAgent = (): void => {
    if (!setupRepo) {
      return
    }
    setAgentLaunching(true)
    void launchEnvironmentSetupAgent({ repoId: setupRepo.id })
      .then((launched) => {
        if (launched) {
          useAppStore.getState().recordFeatureInteraction('ephemeral-vm-setup')
        }
      })
      .catch(() => undefined)
      .then(() => {
        if (mountedRef.current) {
          setAgentLaunching(false)
        }
      })
  }

  const recipes = (catalog.data ?? []).flatMap((entry) =>
    entry.recipes.map((recipe) => ({ entry, recipe }))
  )
  const recipePlaces = useRememberedRowCount('vm-recipes', catalog.loaded, recipes.length) ?? 0
  const failedTitle = t('emptyState.cloudVm.recipesLoadFailed', 'Couldn’t load Cloud VM recipes')
  const tryAgain = {
    label: t('emptyState.retry', 'Try again'),
    retry: true,
    busy: isLoading,
    onClick: () => void refresh()
  }

  return (
    <div className="space-y-3" data-settings-section="ephemeral-vms">
      <AgentSkillSetupPanel
        title={t(
          'auto.components.settings.EphemeralVmsPane.cloudVmSkillTitle',
          'Cloud VM setup skill'
        )}
        description={t(
          'auto.components.settings.EphemeralVmsPane.skillDescription',
          'Sets up, builds, authenticates, and validates repo-owned environment recipes.'
        )}
        skillNames={[EPHEMERAL_VMS_SKILL_NAME]}
        installed={skillDetected}
        loading={skillLoading}
        error={activeSkillRuntime.installDisabledReason ?? skillError}
        installDisabled={Boolean(activeSkillRuntime.installDisabledReason)}
        icon={<Server className="size-5" />}
        onRecheck={refreshSkill}
        freshnessSkillName={
          activeSkillRuntime.canUseSkillFreshness ? EPHEMERAL_VMS_SKILL_NAME : undefined
        }
      />

      <div className="space-y-3 rounded-settings-group border border-border bg-settings-surface p-4">
        <div className="text-sm font-medium">
          {t(
            'auto.components.settings.EphemeralVmsPane.whatTitle',
            'What the skill does, with you'
          )}
        </div>
        <ul className="space-y-2">
          <WhatItem
            text={t(
              'auto.components.settings.EphemeralVmsPane.whatScaffold',
              'Writes the recipe & scripts for your provider — connected over a Knotport server or SSH.'
            )}
          />
          <WhatItem
            text={t(
              'auto.components.settings.EphemeralVmsPane.whatBuild',
              'Builds a reusable base image and signs your agent in.'
            )}
          />
          <WhatItem
            text={t(
              'auto.components.settings.EphemeralVmsPane.whatValidate',
              'Validates it so you can create a workspace on it.'
            )}
          />
        </ul>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
          <Button
            type="button"
            size="sm"
            busy={agentLaunching}
            disabled={!setupRepo}
            onClick={setUpWithAgent}
          >
            <Bot />
            {t('auto.components.settings.EphemeralVmsPane.setUpWithAgent', 'Set up with agent')}
          </Button>
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">
            {setupRepo
              ? t(
                  'auto.components.settings.EphemeralVmsPane.setUpWithAgentHint',
                  'Starts your default agent in {{repo}}. It edits knotport.yaml, runs the doctors until they pass, and opens a PR.',
                  { repo: setupRepo.displayName }
                )
              : t(
                  'auto.components.settings.EphemeralVmsPane.setUpWithAgentNoRepo',
                  'Add a project first.'
                )}
          </span>
        </div>
        <div className="space-y-2 pt-1">
          <div className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.EphemeralVmsPane.promptHint',
              'In any workspace, ask your agent:'
            )}
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-settings-control px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
              {AGENT_PROMPT}
            </code>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="shrink-0 gap-1.5"
              aria-label={
                promptCopied
                  ? t('auto.components.settings.EphemeralVmsPane.copied', 'Copied')
                  : t('auto.components.settings.EphemeralVmsPane.copy', 'Copy')
              }
              onClick={() => void copyPrompt()}
            >
              {promptCopied ? <Check className="size-3" /> : <Copy className="size-3" />}
            </Button>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="text-sm font-medium">
              {t('auto.components.settings.EphemeralVmsPane.recipes', 'Recipes')}
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'auto.components.settings.EphemeralVmsPane.recipesHelp',
                'Recipes from knotport.yaml and enabled plugins show up here, ready to launch a workspace on.'
              )}
            </p>
          </div>
          {/* The failed state below offers Try again, so this keeps its place unseen meanwhile. */}
          <span className={failedFirst ? 'invisible contents' : 'contents'}>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={t(
                'auto.components.settings.EphemeralVmsPane.cloudVmRefresh',
                'Refresh Cloud VM recipes'
              )}
              onClick={() => void refresh()}
              busy={isLoading}
            >
              <RefreshCw />
            </Button>
          </span>
        </div>

        {failedFirst ? (
          // The failure takes the placeholder's place and height, held by an unseen copy of it, so
          // nothing below moves whether the first answer brings recipes or a failure.
          <div className="grid">
            <div aria-hidden className="invisible col-start-1 row-start-1">
              <RecipesPlaceholder places={recipePlaces} announce={false} />
            </div>
            <div className="col-start-1 row-start-1 self-center">
              {recipePlaces >= FAILED_CARD_MIN_RECIPES ? (
                <EmptyState
                  size="card"
                  kind="failed"
                  picture={<DuotoneAlertTriangle size={22} />}
                  title={failedTitle}
                  primaryAction={tryAgain}
                />
              ) : (
                <EmptyState size="row" kind="failed" title={failedTitle} primaryAction={tryAgain} />
              )}
            </div>
          </div>
        ) : catalog.loading ? (
          <RecipesPlaceholder places={recipePlaces} />
        ) : recipes.length === 0 ? (
          <EmptyState
            size="row"
            kind="first-use"
            title={t('emptyState.cloudVm.noRecipes', 'No Cloud VM recipes yet')}
          />
        ) : (
          <RecipeList>
            {recipes.map(({ entry, recipe }) => (
              <EphemeralVmRecipeRow
                key={`${entry.repoId}:${recipe.id}`}
                entry={entry}
                recipe={recipe}
                credentialEnvNames={credentialEnvNames}
                onUse={() => openWorkspaceComposerForRecipe(entry.repoId, recipe.id)}
              />
            ))}
          </RecipeList>
        )}
      </div>
    </div>
  )
}

/**
 * Recipes on their way: the rows remembered from the last visit in the list they come back to, or, with
 * none remembered, the box of the one-row empty state, so either answer lands in place.
 */
function RecipesPlaceholder({
  places,
  announce = true
}: {
  places: number
  /** Off where the placeholder only holds the space of something else. */
  announce?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  if (places === 0) {
    return (
      <div
        className="flex min-h-9 flex-col justify-center px-3 py-2 text-xs"
        role={announce ? 'status' : undefined}
        aria-label={
          announce ? t('emptyState.cloudVm.loadingRecipes', 'Loading Cloud VM recipes') : undefined
        }
      >
        <span className="leading-4">
          <SkeletonText>
            {t('emptyState.cloudVm.noRecipes', 'No Cloud VM recipes yet')}
          </SkeletonText>
        </span>
      </div>
    )
  }
  // One box, with the status outside the list: the last row has no divider below it, as the last
  // recipe has none, and the box is as tall as the list with or without the status.
  return (
    <div>
      <RecipeList>
        {Array.from({ length: places }, (_, index) => (
          <EphemeralVmRecipeRowSkeleton key={index} />
        ))}
      </RecipeList>
      {announce ? (
        <span role="status" className="sr-only">
          {t('auto.components.settings.EphemeralVmsPane.checking', 'Checking recipes...')}
        </span>
      ) : null}
    </div>
  )
}

/** One list for the recipes and the rows standing in for them, so they share one frame. */
function RecipeList({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="overflow-hidden rounded-settings-group border border-border bg-settings-surface">
      <div className="divide-y divide-settings-divider">{children}</div>
    </div>
  )
}

function WhatItem({ text }: { text: string }): React.JSX.Element {
  return (
    <li className="flex items-start gap-2.5 text-sm text-muted-foreground">
      <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span>{text}</span>
    </li>
  )
}
