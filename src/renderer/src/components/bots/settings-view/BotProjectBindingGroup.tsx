import { botTarget } from '@/lib/bot-hosts'
import { FolderKanban, KeyRound, ListChecks } from 'lucide-react'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { NATIVE_OWNER_EXECUTION_CAPABILITY } from '../../../../../shared/security/github-broker-contract'
import { useAppStore } from '@/store'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'
import { botProjectGitHubIssueRepository } from '../../../../../shared/bots/bot-project-context'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

type BotProjectBindingGroupProps = {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}

const STANDALONE_VALUE = '__standalone__'

export function BotProjectBindingGroup({
  bot,
  update
}: BotProjectBindingGroupProps): React.JSX.Element {
  const t = useTranslate()
  const nativeOwner = useStructuredAgentSessionHostCapabilityState(
    bot.hostId === LOCAL_EXECUTION_HOST_ID && !bot.shareViewer ? botTarget(bot) : null,
    NATIVE_OWNER_EXECUTION_CAPABILITY
  )
  const projects = useAppStore((state) => state.projects)
  const repos = useAppStore((state) => state.repos)
  const boundProject = projects.find((entry) => entry.id === bot.projectId) ?? null
  const issueRepositories =
    boundProject && bot.hostId === LOCAL_EXECUTION_HOST_ID
      ? repos.flatMap((repo) => {
          const repository = botProjectGitHubIssueRepository(boundProject, repo)
          return repository ? [{ projectId: boundProject.id, repoId: repo.id, repository }] : []
        })
      : []
  const canChooseIssueScope =
    bot.agent === 'codex' &&
    isMacUserAgent() &&
    isLocalDesktopHost() &&
    issueRepositories.length > 0
  const declaredSecrets = boundProject?.config?.secretDeclarations ?? []
  const grantedSet = new Set(bot.projectSecretGrants ?? [])

  const handleProjectChange = (value: string): void => {
    if (value === STANDALONE_VALUE) {
      void update({ projectId: null, projectSecretGrants: [] })
      return
    }
    // Reset secret grants when switching projects so secrets never carry over implicitly.
    void update({ projectId: value, projectSecretGrants: [] })
  }

  const handleToggleSecretGrant = (name: string): void => {
    const next = grantedSet.has(name)
      ? [...grantedSet].filter((entry) => entry !== name)
      : [...grantedSet, name]
    void update({ projectSecretGrants: next })
  }

  const boundProjectLabel = t('bots.settingsView.boundProject', 'Bound project')
  const issuesLabel = t('bots.settingsView.projectGitHubIssues', 'GitHub issues')
  const issuePreference = bot.projectGitHubIssueRepo
  const selectedIssueRepository = issueRepositories.find(
    (entry) =>
      entry.repoId === issuePreference?.repoId && entry.repository === issuePreference.repository
  )

  return (
    <SettingsInsetGroup title={t('bots.settingsView.project', 'Project')}>
      <SettingsInsetRow
        icon={<FolderKanban />}
        title={boundProjectLabel}
        detail={t(
          'bots.settingsView.boundProjectDetail',
          'Optional. Leave unset to keep this bot as a standalone folder bot.'
        )}
        wrapDetail
        wrapEnd="wide"
        end={
          <Select
            value={boundProject ? boundProject.id : STANDALONE_VALUE}
            onValueChange={handleProjectChange}
          >
            <SelectTrigger
              size="sm"
              density="compact"
              aria-label={boundProjectLabel}
              className="w-full min-w-0 @[420px]/inset-group:w-48"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={STANDALONE_VALUE}>
                {t('bots.settingsView.standaloneBot', 'None (standalone)')}
              </SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {issuePreference ||
      (issueRepositories.length > 0 &&
        (nativeOwner !== 'supported' || issuePreference === null)) ? (
        <SettingsInsetRow
          icon={<ListChecks />}
          title={issuesLabel}
          detail={
            <>
              {canChooseIssueScope
                ? t(
                    'bots.settingsView.projectGitHubIssuesOwnerDetail',
                    'Allow your direct requests in local Codex chats with Full Access to read and create issues in this repository.'
                  )
                : t(
                    'bots.settingsView.projectGitHubIssuesDetail',
                    'To use GitHub CLI, open a chat in the repository’s project.'
                  )}
              {issuePreference && (!canChooseIssueScope || !selectedIssueRepository) ? (
                <span className="block">
                  {t(
                    'bots.settingsView.projectGitHubIssuesSaved',
                    'Saved repository: {{repository}}',
                    { repository: issuePreference.repository }
                  )}
                </span>
              ) : null}
            </>
          }
          wrapDetail
          end={
            canChooseIssueScope ? (
              <Select
                value={
                  selectedIssueRepository?.repoId ??
                  (issuePreference === null ? STANDALONE_VALUE : '')
                }
                onValueChange={(value) =>
                  void update({
                    projectGitHubIssueRepo:
                      issueRepositories.find(({ repoId }) => repoId === value) ?? null
                  })
                }
              >
                <SelectTrigger size="sm" density="compact" aria-label={issuesLabel}>
                  <SelectValue
                    placeholder={t(
                      'bots.settingsView.projectGitHubIssuesUnset',
                      'Choose a repository'
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={STANDALONE_VALUE}>
                    {t('bots.settingsView.projectGitHubIssuesOff', 'Off')}
                  </SelectItem>
                  {issueRepositories.map(({ repoId, repository }) => (
                    <SelectItem key={repoId} value={repoId}>
                      {repository}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : issuePreference ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void update({ projectGitHubIssueRepo: null })}
              >
                {t('bots.settingsView.projectGitHubIssuesClear', 'Clear saved repository')}
              </Button>
            ) : issuePreference === null ? (
              t('bots.settingsView.projectGitHubIssuesOff', 'Off')
            ) : null
          }
        />
      ) : null}
      {boundProject && declaredSecrets.length > 0
        ? declaredSecrets.map((decl) => (
            <SettingsInsetRow
              key={decl.name}
              icon={<KeyRound />}
              title={decl.name}
              detail={
                decl.description ??
                t(
                  'bots.settingsView.secretGrantDetail',
                  'Allow this bot to use this project secret during owner-approved runs.'
                )
              }
              wrapDetail
              end={
                <Switch
                  size="compact"
                  checked={grantedSet.has(decl.name)}
                  aria-label={decl.name}
                  onCheckedChange={() => handleToggleSecretGrant(decl.name)}
                />
              }
            />
          ))
        : null}
    </SettingsInsetGroup>
  )
}
