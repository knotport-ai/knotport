import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronRight, Plus } from 'lucide-react'
import { Button } from '../../../ui/button'
import { Collapse } from '@/components/ui/collapse'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { getRepositoryHookScriptTextareaRows } from '@/components/script-editor/rows/script-textarea-rows'
import type {
  LocalCommandSourcePolicyNotice,
  LocalHookField
} from './repository-hook-settings-draft'
import { StatusBadge } from '@/components/ui/status-badge'
import { SwapLabel, SwapSlot } from '@/components/ui/swap-label'

function getEnvVars(t: Translate = translate): { name: string; description: string }[] {
  return [
    {
      name: '$KNOTPORT_ROOT_PATH',
      description: t(
        'auto.components.settings.RepositoryHooksSection.30952c4aa4',
        'Path to the main repo checkout. Useful for copying shared files, like .env, into a worktree.'
      )
    },
    {
      name: '$KNOTPORT_WORKTREE_PATH',
      description: t(
        'auto.components.settings.RepositoryHooksSection.54c73d88d0',
        'Path to the worktree being created. Setup commands run from this directory.'
      )
    },
    {
      name: '$KNOTPORT_WORKSPACE_NAME',
      description: t(
        'auto.components.settings.RepositoryHooksSection.0fa21e19ec',
        'Name of the workspace, usually based on the branch name.'
      )
    }
  ]
}

function EnvironmentVariableReference(): React.JSX.Element {
  const t = useTranslate()
  const envVars = getEnvVars(t)
  return (
    <details className="group space-y-1.5 text-xs text-muted-foreground">
      <summary className="flex w-full cursor-pointer list-none items-center gap-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {t(
          'components.settings.repositoryHooks.availableEnvVars',
          'Available environment variables'
        )}
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 transition-transform motion-reduce:transition-none group-open:rotate-90"
        />
      </summary>
      <dl className="space-y-2">
        {envVars.map(({ name, description }) => (
          <div key={name} className="space-y-0.5">
            <dt className="font-mono text-foreground">{name}</dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function SaveIndicator({ status }: { status: 'idle' | 'saving' | 'saved' }) {
  const t = useTranslate()
  return (
    <span className="shrink-0 text-[11px] text-muted-foreground" aria-live="polite">
      <SwapSlot present={status !== 'idle'}>
        <SwapLabel
          active={status === 'saving' ? 'saving' : 'saved'}
          align="end"
          options={{
            saving: (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-status-dot-warning" />
                {t('auto.components.settings.RepositoryHooksSection.81057d5f71', 'Saving...')}
              </span>
            ),
            saved: (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-status-dot-success" />
                {t('auto.components.settings.RepositoryHooksSection.2b6356e744', 'Saved')}
              </span>
            )
          }}
        />
      </SwapSlot>
    </span>
  )
}

export function RepositoryHookScriptSetting({
  field,
  value,
  hasShared,
  sharedScript,
  onChange,
  onCommit,
  sectionId
}: {
  field: LocalHookField
  value: string
  hasShared: boolean
  sharedScript: string | undefined
  onChange: (next: string) => void
  onCommit: () => void
  sectionId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [showLocal, setShowLocal] = useState(value.length > 0)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const lastValueRef = useRef(value)
  const savedTimerRef = useRef<number | null>(null)
  useEffect(() => {
    if (value === lastValueRef.current) {
      return
    }
    lastValueRef.current = value
    setSaveStatus('saving')
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current)
    }
    savedTimerRef.current = window.setTimeout(() => {
      setSaveStatus('saved')
      savedTimerRef.current = window.setTimeout(() => {
        setSaveStatus('idle')
        savedTimerRef.current = null
      }, 1500)
    }, 250)
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current)
        savedTimerRef.current = null
      }
    }
  }, [value])

  const showLocalEditor = showLocal || value.length > 0 || !hasShared
  return (
    <div className="space-y-3" id={sectionId}>
      <div className="space-y-1">
        <h5 className="text-sm font-semibold">{field.label}</h5>
        <p className="text-xs text-muted-foreground">{field.description}</p>
      </div>
      <EnvironmentVariableReference />
      {hasShared ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <StatusBadge variant="tag" className="gap-1.5">
              {t('auto.components.settings.RepositoryHooksSection.39da2ae12f', 'knotport.yaml')}
              <span className="ms-0.5 font-normal">
                {t(
                  'auto.components.settings.RepositoryHooksSection.f828e1de19',
                  '- shared with your team'
                )}
              </span>
            </StatusBadge>
            <span className="text-[11px] text-muted-foreground">
              {t('auto.components.settings.RepositoryHooksSection.b113344b6a', 'Edit')}{' '}
              <code className="rounded bg-muted px-1 py-0.5">
                {t('auto.components.settings.RepositoryHooksSection.39da2ae12f', 'knotport.yaml')}
              </code>{' '}
              {t('auto.components.settings.RepositoryHooksSection.7e4427b4a2', 'to change.')}
            </span>
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-settings-control p-3 font-mono text-[11.5px] leading-5 text-foreground">
            {sharedScript ?? ''}
          </pre>
        </div>
      ) : null}
      <div>
        {!showLocalEditor ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowLocal(true)}
            className="gap-1.5"
          >
            <Plus className="size-3.5" />
            {t('auto.components.settings.RepositoryHooksSection.5d940bde5c', 'Add local script')}
          </Button>
        ) : null}
        <Collapse open={showLocalEditor}>
          <div className="space-y-2">
            {hasShared ? (
              <StatusBadge variant="tag" className="flex">
                {t('auto.components.settings.RepositoryHooksSection.2d03a514db', 'local')}
                <span className="ms-0.5 font-normal">
                  {t(
                    'auto.components.settings.RepositoryHooksSection.40a446ae16',
                    '- just for you, on this machine'
                  )}
                </span>
              </StatusBadge>
            ) : null}
            <textarea
              value={value}
              aria-label={field.label}
              onChange={(event) => onChange(event.target.value)}
              onBlur={onCommit}
              placeholder={field.placeholder}
              spellCheck={false}
              rows={getRepositoryHookScriptTextareaRows(value)}
              className="w-full min-w-0 resize-y rounded-lg bg-settings-control px-3 py-2 font-mono text-[12px] leading-[1.55] transition-[color,background-color,box-shadow] outline-none placeholder:italic placeholder:text-muted-foreground focus-visible:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/35 dark:focus-visible:bg-settings-control-hover"
            />
            <div className="flex items-start justify-between gap-3">
              <p className="text-[11px] text-muted-foreground">
                {t(
                  'auto.components.settings.RepositoryHooksSection.8c2893fae0',
                  'Runs as a single shell script. Saved on this machine.'
                )}
              </p>
              <SaveIndicator status={saveStatus} />
            </div>
          </div>
        </Collapse>
      </div>
    </div>
  )
}

export function LocalCommandSourceNotice({
  notice,
  onSelectPolicy
}: {
  notice: LocalCommandSourcePolicyNotice
  onSelectPolicy: (policy: 'local-only' | 'run-both') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300" />
        <div className="space-y-1">
          <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
            {t(
              'auto.components.settings.RepositoryHooksSection.5426ecbdcb',
              'Local scripts will not run'
            )}
          </p>
          <p className="text-xs leading-5 text-muted-foreground">
            <SwapLabel
              active={notice.kind}
              options={{
                checking: t(
                  'auto.components.settings.RepositoryHooksSection.7f78e5eea6',
                  'Local scripts are saved. Knotport is still checking knotport.yaml before it can recommend which script source to use.'
                ),
                action: t(
                  'auto.components.settings.RepositoryHooksSection.0ce113fd7b',
                  'Local scripts are saved, but Script Source is set to knotport.yaml only.'
                )
              }}
            />
          </p>
        </div>
      </div>
      <div className="flex min-h-8 shrink-0 items-center">
        {notice.kind === 'action' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onSelectPolicy(notice.policy)}
          >
            {notice.label}
          </Button>
        ) : (
          <StatusBadge tone="neutral" busy>
            {t('auto.components.settings.RepositoryHooksSection.673a7fd10e', 'Checking...')}
          </StatusBadge>
        )}
      </div>
    </div>
  )
}
