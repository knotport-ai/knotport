import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, KanbanSquare, RefreshCw, TriangleAlert } from 'lucide-react'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  GitHubProjectSettings,
  GitHubProjectSummary
} from '../../../../../shared/github/projects/project-types'
import type { GitHubProjectViewError } from '../../../../../shared/github/projects/project-result-types'
import {
  githubProjectHost,
  githubProjectIdentityKey
} from '../../../../../shared/github/projects/project-identity'
import { Button } from '@/components/ui/button'
import { RailPageEmptyState } from '@/components/rail-page/RailPageEmptyState'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  LIST_TABLE_ROW_CLASS,
  LIST_TABLE_ROW_DETAIL_CLASS,
  LIST_TABLE_ROW_TITLE_CLASS
} from '@/lib/list-interaction/list-table-layout'
import { resolveRepoSlug } from '@/lib/workspace/catalog/repo-slug-index'
import { useAppStore } from '@/store/index'
import { projectViewErrorMessage } from '../auth-errors/project-view-error-copy'
import { listProjectViewsForRuntime } from '../picker/project-picker-runtime'
import {
  withProjectSelected,
  type ResolvedProjectSelection
} from '../picker/project-picker-selection'
import { useProjectPickerBrowse } from '../picker/useProjectPickerBrowse'

type RepoScope = { owners: string[]; label: string | null; createUrl: string | null }

const EMPTY_PROJECT_SETTINGS: GitHubProjectSettings = {
  pinned: [],
  recent: [],
  lastViewByProject: {},
  activeProject: null
}

/** The selected repos' GitHub owners, and how to name them ("kordi", or the one owner) in copy. */
function useSelectedRepoScope(selectedRepoIds: ReadonlySet<string>): RepoScope | null {
  // Repo rows are re-created on metadata refreshes; resolve again only when the selection itself changes.
  const selectedKey = useAppStore((state) =>
    state.repos
      .filter((repo) => selectedRepoIds.has(repo.id))
      .map((repo) => `${repo.id}\0${repo.path}`)
      .join('\n')
  )
  const [scope, setScope] = useState<RepoScope | null>(null)
  useEffect(() => {
    let cancelled = false
    const ids = new Set(selectedKey.split('\n').map((line) => line.split('\0')[0]))
    const selected = useAppStore.getState().repos.filter((repo) => ids.has(repo.id))
    void Promise.all(selected.map((repo) => resolveRepoSlug(repo).catch(() => null))).then(
      (slugs) => {
        if (cancelled) {
          return
        }
        const resolved = slugs.flatMap((slug) => {
          const [owner, name] = slug?.split('/') ?? []
          return owner && name ? [{ owner, name }] : []
        })
        const owners = [...new Set(resolved.map(({ owner }) => owner.toLowerCase()))]
        const only = resolved.length === 1 ? resolved[0] : null
        setScope({
          owners,
          label: only ? only.name : owners.length === 1 ? resolved[0].owner : null,
          // A repo's Projects tab can create a project and link it in one step.
          createUrl: only
            ? `https://github.com/${only.owner}/${only.name}/projects`
            : owners.length === 1
              ? `https://github.com/${resolved[0].owner}?tab=projects`
              : null
        })
      }
    )
    return () => {
      cancelled = true
    }
  }, [selectedKey])
  return scope
}

/** The project to open without asking: the most recently opened one in scope, else the only one. */
function projectToOpen(
  candidates: readonly GitHubProjectSummary[],
  recent: GitHubProjectSettings['recent']
): GitHubProjectSummary | null {
  const byKey = new Map(candidates.map((project) => [githubProjectIdentityKey(project), project]))
  const latest = [...recent]
    .sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
    .map((entry) => byKey.get(githubProjectIdentityKey(entry)))
    .find((project) => project !== undefined)
  return latest ?? (candidates.length === 1 ? candidates[0] : null)
}

/**
 * The Projects tab before a project is open: lists the selected repo's (or owner's) GitHub Projects right away,
 * opens the most recent or only one, and otherwise says why there is nothing to show.
 */
export function ProjectViewChooser({
  selectedRepoIds,
  sourceTarget,
  onSelect
}: {
  selectedRepoIds: ReadonlySet<string>
  sourceTarget: RuntimeClientTarget
  onSelect: (selection: ResolvedProjectSelection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const projectSettings = useAppStore(
    (state) => state.settings?.githubProjects ?? EMPTY_PROJECT_SETTINGS
  )
  const updateSettings = useAppStore((state) => state.updateSettings)
  const scope = useSelectedRepoScope(selectedRepoIds)
  const browse = useProjectPickerBrowse(sourceTarget, undefined)
  const { loadBrowse } = browse
  const [loaded, setLoaded] = useState(false)
  const [opening, setOpening] = useState<string | null>(null)
  const [openError, setOpenError] = useState<GitHubProjectViewError | null>(null)
  const autoOpenedRef = useRef(false)

  useEffect(() => {
    // A mount load never wakes a stopped WSL distro; Retry (a click) does.
    void loadBrowse({ wake: false }).finally(() => {
      if (mountedRef.current) {
        setLoaded(true)
      }
    })
  }, [loadBrowse, mountedRef])

  const candidates = useMemo(() => {
    if (!scope || scope.owners.length === 0) {
      return browse.browseProjects
    }
    const owners = new Set(scope.owners)
    return browse.browseProjects.filter((project) => owners.has(project.owner.toLowerCase()))
  }, [browse.browseProjects, scope])

  const openProject = useCallback(
    async (project: GitHubProjectSummary, wake: boolean) => {
      const key = githubProjectIdentityKey(project)
      setOpening(key)
      setOpenError(null)
      try {
        let viewId = projectSettings.lastViewByProject[key]?.viewId
        if (!viewId) {
          const result = await listProjectViewsForRuntime(
            sourceTarget,
            {
              owner: project.owner,
              ownerType: project.ownerType,
              projectNumber: project.number,
              host: githubProjectHost(project.host)
            },
            { wake }
          )
          if (!result.ok) {
            if (mountedRef.current) {
              setOpenError(result.error)
            }
            return
          }
          // GitHub's first view is the project's default.
          viewId = [...result.views].sort((a, b) => a.number - b.number)[0]?.id
        }
        if (!viewId || !mountedRef.current) {
          return
        }
        const selection: ResolvedProjectSelection = {
          owner: project.owner,
          ownerType: project.ownerType,
          projectNumber: project.number,
          host: githubProjectHost(project.host),
          viewId
        }
        await updateSettings({ githubProjects: withProjectSelected(projectSettings, selection) })
        if (mountedRef.current) {
          onSelect(selection)
        }
      } finally {
        if (mountedRef.current) {
          setOpening(null)
        }
      }
    },
    [mountedRef, onSelect, projectSettings, sourceTarget, updateSettings]
  )

  const ready = loaded && !browse.browseLoading && scope !== null
  useEffect(() => {
    if (!ready || browse.browseError || autoOpenedRef.current) {
      return
    }
    const project = projectToOpen(candidates, projectSettings.recent)
    if (project) {
      autoOpenedRef.current = true
      void openProject(project, false)
    }
  }, [browse.browseError, candidates, openProject, projectSettings.recent, ready])

  const retry = (): void => {
    autoOpenedRef.current = false
    setOpenError(null)
    void loadBrowse({ wake: true })
  }
  const error = browse.browseError ?? openError
  const scopeLabel = scope?.label

  if (!ready || (opening && !error)) {
    return (
      <RailPageEmptyState
        busy
        title={
          opening
            ? t('projectViews.chooser.opening', 'Opening project…')
            : t('projectViews.chooser.loading', 'Loading GitHub Projects…')
        }
      />
    )
  }
  if (error) {
    return (
      <RailPageEmptyState
        icon={<TriangleAlert />}
        title={t('projectViews.chooser.loadFailed', "Couldn't load GitHub Projects")}
        detail={projectViewErrorMessage(error)}
        actions={
          <Button type="button" variant="outline" size="toolbar" onClick={retry}>
            <RefreshCw />
            {t('projectViews.chooser.retry', 'Try again')}
          </Button>
        }
      />
    )
  }
  if (candidates.length === 0) {
    return (
      <RailPageEmptyState
        icon={<KanbanSquare />}
        title={
          scopeLabel
            ? t('projectViews.chooser.noneFor', 'No GitHub Projects for {{name}}', {
                name: scopeLabel
              })
            : t('projectViews.chooser.none', 'No GitHub Projects yet')
        }
        detail={
          browse.browseProjects.length > 0
            ? t(
                'projectViews.chooser.noneForDetail',
                'None of your projects belong to this owner. Create one on GitHub, or pick another project above.'
              )
            : t(
                'projectViews.chooser.noneDetail',
                'Create a project on GitHub to plan work here, then refresh.'
              )
        }
        actions={
          scope?.createUrl ? (
            <Button
              type="button"
              variant="outline"
              size="toolbar"
              onClick={(event) => openAppHttpLink(scope.createUrl ?? '', { event })}
            >
              <ExternalLink />
              {t('projectViews.chooser.create', 'Create a project')}
            </Button>
          ) : null
        }
      />
    )
  }
  return (
    <RailPageScroll className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
      <p className="px-(--rail-page-gutter) pt-3 pb-1 text-xs text-muted-foreground">
        {scopeLabel
          ? t('projectViews.chooser.listFor', 'GitHub Projects for {{name}}', { name: scopeLabel })
          : t('projectViews.chooser.list', 'Your GitHub Projects')}
      </p>
      <ul>
        {candidates.map((project) => (
          <li key={project.id}>
            <button
              type="button"
              className={cn(LIST_TABLE_ROW_CLASS, 'flex min-h-10 py-2')}
              onClick={() => void openProject(project, true)}
            >
              <KanbanSquare className="size-4 shrink-0 text-muted-foreground" />
              <span className={cn('min-w-0 flex-1 truncate', LIST_TABLE_ROW_TITLE_CLASS)}>
                {project.title}
              </span>
              <span className={cn('shrink-0 tabular-nums', LIST_TABLE_ROW_DETAIL_CLASS)}>
                {project.owner} · #{project.number}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </RailPageScroll>
  )
}
