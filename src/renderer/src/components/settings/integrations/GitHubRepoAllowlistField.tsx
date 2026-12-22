import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { BotLinkedRepoPickerPopover } from '@/components/bots/BotLinkedRepoPickerPopover'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { useUserManagedRepos } from '@/store/repos/user-managed-repos'
import { normalizeAllowedGitHubRepos } from '../../../../../shared/context-adapters/permission-policy'
import { splitGitRemoteKey } from '../../../../../shared/git/remotes/git-remote-identity'
import type { Repo } from '../../../../../shared/repository/repo-types'

const NONE: ReadonlySet<string> = new Set()

function githubSlug(repo: Repo): string | null {
  const parts = splitGitRemoteKey(repo.gitRemoteIdentity?.canonicalKey, (host) => host)
  return parts?.host === 'github.com'
    ? (normalizeAllowedGitHubRepos([parts.tail])[0] ?? null)
    : null
}

/** The repositories a bot or agent may change on its own, as chips with a place to type the next. */
export function GitHubRepoAllowlistField({
  name,
  repos,
  saving,
  autoFocus = false,
  hint,
  onChange
}: {
  name: string
  repos: readonly string[]
  saving: boolean
  autoFocus?: boolean
  hint?: string
  onChange: (repos: readonly string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [typed, setTyped] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [picking, setPicking] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const managed = useUserManagedRepos()
  const sshTargetLabels = useAppStore(useShallow((state) => state.sshTargetLabels))
  const slugs = useMemo(
    () => new Map(managed.flatMap((repo) => [[repo.id, githubSlug(repo)] as const])),
    [managed]
  )
  const listed = managed.filter((repo) => slugs.get(repo.id))

  useEffect(() => {
    if (autoFocus) {
      input.current?.focus()
    }
  }, [autoFocus])

  const add = (): void => {
    const text = typed.trim().replace(/,$/, '')
    if (!text || saving) {
      return
    }
    const [slug] = normalizeAllowedGitHubRepos([text])
    if (!slug) {
      setInvalid(true)
      return
    }
    setTyped('')
    if (!repos.includes(slug)) {
      onChange([...repos, slug])
    }
  }
  const remove = (slug: string): void => onChange(repos.filter((repo) => repo !== slug))

  return (
    <div className="pt-0.5 pb-1 pl-[30px]">
      <div className="flex flex-wrap items-center gap-1.5 rounded-md px-1.5 py-1 focus-within:bg-accent/40">
        {repos.map((repo) => (
          <span
            key={repo}
            className="inline-flex max-w-full items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-xs text-foreground"
          >
            <span className="truncate">{repo}</span>
            <button
              type="button"
              disabled={saving}
              aria-label={t('settings.connections.repos.remove', 'Remove {{repo}}', { repo })}
              className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground disabled:opacity-50"
              onClick={() => remove(repo)}
            >
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <Input
          surface="inline"
          density="row"
          focusFeedback="field"
          ref={input}
          value={typed}
          // Kept enabled so typing one repository after another never loses the caret.
          readOnly={saving}
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={invalid}
          aria-label={t(
            'settings.connections.repos.label',
            'Repositories {{name}} may change without asking',
            { name }
          )}
          placeholder={t('settings.connections.repos.placeholder', 'owner/name')}
          className="w-auto min-w-28 flex-1"
          onChange={(event) => {
            setInvalid(false)
            setTyped(event.target.value)
          }}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault()
              add()
            } else if (event.key === 'Backspace' && typed === '' && repos.length > 0 && !saving) {
              event.preventDefault()
              remove(repos.at(-1) ?? '')
            }
          }}
        />
        {listed.length > 0 ? (
          <BotLinkedRepoPickerPopover
            open={picking}
            onOpenChange={setPicking}
            offline={false}
            saving={saving}
            managedRepos={listed}
            projectRepoIds={NONE}
            directRepoIds={listed
              .filter((repo) => repos.includes(slugs.get(repo.id) ?? ''))
              .map((repo) => repo.id)}
            sshTargetLabels={sshTargetLabels}
            onToggleRepo={(repoId) => {
              const slug = slugs.get(repoId)
              if (slug) {
                onChange(
                  repos.includes(slug) ? repos.filter((repo) => repo !== slug) : [...repos, slug]
                )
              }
            }}
          />
        ) : null}
      </div>
      <p
        role={invalid ? 'alert' : undefined}
        className={`px-1.5 text-xs ${invalid ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {invalid
          ? t('settings.connections.repos.invalid', 'Use owner/name.')
          : (hint ??
            t(
              'settings.connections.repos.note',
              'Changes elsewhere are refused. Merges and approvals still ask every time.'
            ))}
      </p>
    </div>
  )
}
