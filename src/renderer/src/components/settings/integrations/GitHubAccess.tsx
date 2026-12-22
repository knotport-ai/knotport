// GitHub's access is a mode and the repositories it covers, so both are edited in one place.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import type { BotConnectorPermissionMode } from '../../../../../shared/context-adapters/types'
import type { ConnectionPrincipal } from '../../../../../shared/connections/connection-views'
import { GitHubRepoAllowlistField } from './GitHubRepoAllowlistField'

type GitHubGrant = Pick<ConnectionPrincipal, 'mode' | 'allowedRepos' | 'allRepos'>
const NO_REPOS: readonly string[] = []

/**
 * Auto write needs a repository first, so picking it opens the field and saves nothing; the first
 * repository saves both together.
 */
export function useGitHubAccess({
  name,
  grant,
  saving,
  onChange
}: {
  name: string
  /** Null for a service that isn't GitHub. */
  grant: GitHubGrant | null
  saving: boolean
  onChange: (mode: BotConnectorPermissionMode, allowedRepos?: readonly string[]) => void
}): {
  pick: (mode: BotConnectorPermissionMode) => void
  limit: React.ReactNode
  field: React.ReactNode
} {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [opening, setOpening] = useState(false)
  const repos = grant?.allowedRepos ?? NO_REPOS
  const everyRepo = grant?.mode === 'auto_write' && grant.allRepos === true

  const pick = (mode: BotConnectorPermissionMode): void => {
    const needsRepos = grant !== null && mode === 'auto_write' && repos.length === 0
    setOpening(needsRepos)
    if (!needsRepos) {
      onChange(mode)
    }
  }

  const change = async (next: readonly string[]): Promise<void> => {
    if (!grant) {
      return
    }
    if (next.length > 0) {
      onChange(opening ? 'auto_write' : grant.mode, next)
      setOpening(false)
      return
    }
    if (grant.mode !== 'auto_write') {
      onChange(grant.mode, next)
      return
    }
    const agreed = await confirm({
      title: t('settings.connections.repos.lastTitle', 'Remove the last repository?'),
      description: t(
        'settings.connections.repos.lastDescription',
        '{{name}} goes back to Ask on write.',
        { name }
      ),
      confirmLabel: t('settings.connections.repos.lastConfirm', 'Remove')
    })
    if (agreed) {
      onChange('ask_on_write', next)
    }
  }

  const writes = grant?.mode === 'auto_write' || grant?.mode === 'ask_on_write'
  const shown = grant !== null && (opening || (writes && repos.length > 0))
  return {
    pick,
    limit:
      everyRepo && !opening ? (
        <Button type="button" variant="ghost" size="xs" onClick={() => setOpening(true)}>
          {t('settings.connections.repos.limit', 'Limit…')}
        </Button>
      ) : null,
    field: shown ? (
      <GitHubRepoAllowlistField
        name={name}
        repos={repos}
        saving={saving}
        autoFocus={opening}
        hint={
          opening
            ? t(
                'settings.connections.repos.needed',
                'Auto write on GitHub needs at least one repository. Merges and approvals still ask every time.'
              )
            : undefined
        }
        onChange={(next) => void change(next)}
      />
    ) : null
  }
}
