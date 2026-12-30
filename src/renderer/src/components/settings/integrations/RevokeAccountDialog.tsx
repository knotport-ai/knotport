import { useId, useState } from 'react'
import { AlertTriangle, ExternalLink } from 'lucide-react'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useTranslate } from '@/i18n/use-translate'
import type { ContextConnectionSummary } from '../../../../../shared/context-adapters/types'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { activeUsageLines, type UsageLine } from './connections-usage-rows'
import { ConnectionAgentIcon, ConnectionBotIcon } from './PrincipalTierLine'
import { isHostGitHub, REVOKE_LEVELS, revokeChoices, type RevokeLevel } from './revoke-levels'

export type RevokeRequest =
  | { level: 'principal'; line: UsageLine }
  | { level: 'this_computer' | 'provider' }

/** An account an environment variable signs in can only be taken away there. */
const comesFromEnvironment = (message: string): boolean => message.includes('environment')

export function RevokeAccountDialog({
  connection,
  name,
  lines,
  onRevoke,
  onClose
}: {
  connection: ContextConnectionSummary
  name: string
  lines: readonly UsageLine[]
  /** Rejects with the host's reason. */
  onRevoke: (request: RevokeRequest) => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const active = activeUsageLines(lines)
  const [level, setLevel] = useState<RevokeLevel>(active.length > 0 ? 'principal' : 'this_computer')
  const [chosen, setChosen] = useState<string | null>(active[0]?.key ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [signOutRefused, setSignOutRefused] = useState<string | null>(null)
  const choices = revokeChoices(
    { connection, name, hasPrincipals: active.length > 0, signOutRefused },
    t
  )
  const signsGhOut = isHostGitHub(connection) && level !== 'principal'
  const line = active.find(({ key }) => key === chosen)
  const refused = choices.find((choice) => choice.level === level)?.refused !== undefined
  const confirmLabel = (): string => {
    switch (level) {
      case 'principal':
        return t('settings.connections.revoke.stopAccess', 'Stop access')
      case 'this_computer':
        return signsGhOut
          ? t('settings.connections.revoke.signOutGh', 'Sign out of GitHub and gh')
          : t('settings.connections.revoke.signOut', 'Sign out')
      case 'provider':
        return t('settings.connections.revoke.revoke', 'Revoke')
    }
  }

  const submit = (): void => {
    const request: RevokeRequest | null =
      level === 'principal' ? (line ? { level, line } : null) : { level }
    if (!request || refused) {
      return
    }
    setBusy(true)
    setError(null)
    void onRevoke(request)
      .then(onClose, (reason: unknown) => {
        const message = errorMessage(reason)
        if (level === 'this_computer' && comesFromEnvironment(message)) {
          setSignOutRefused(message)
        } else {
          setError(message)
        }
      })
      .finally(() => setBusy(false))
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent steadyTop density="compact" busy={busy}>
        <DialogHeader>
          <DialogTitle>
            {t('settings.connections.revoke.title', 'Revoke access to {{name}}', { name })}
          </DialogTitle>
          <DialogDescription>{connection.accountLabel}</DialogDescription>
        </DialogHeader>
        <RadioGroup
          value={level}
          disabled={busy}
          aria-label={t('settings.connections.revoke.how', 'How far to go')}
          onValueChange={(next) => {
            const picked = REVOKE_LEVELS.find((entry) => entry === next)
            if (picked) {
              setLevel(picked)
              setError(null)
            }
          }}
        >
          {choices.map((choice) => (
            <div key={choice.level} className="flex items-start gap-2.5">
              <RadioGroupItem
                variant="dialog"
                id={`${id}-${choice.level}`}
                value={choice.level}
                disabled={busy || choice.refused !== undefined}
                aria-describedby={`${id}-${choice.level}-note`}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1">
                <Label htmlFor={`${id}-${choice.level}`} variant="control">
                  {choice.title}
                </Label>
                <p
                  id={`${id}-${choice.level}-note`}
                  className="mt-0.5 text-xs text-muted-foreground wrap-anywhere"
                >
                  {choice.refused ?? choice.consequence}
                </p>
                {choice.link && choice.refused ? (
                  <Button asChild variant="link" size="inlineText" className="mt-1">
                    <a href={choice.link.url} target="_blank" rel="noreferrer">
                      {choice.link.label}
                      <ExternalLink className="size-3" aria-hidden />
                    </a>
                  </Button>
                ) : null}
                {choice.level === 'principal' && level === 'principal' && active.length > 0 ? (
                  <div className="mt-2 max-h-48 overflow-y-auto scrollbar-sleek">
                    <RadioGroup
                      value={chosen ?? ''}
                      disabled={busy}
                      layout="rows"
                      aria-label={t('settings.connections.revoke.which', 'Which bot or agent')}
                      onValueChange={setChosen}
                    >
                      {active.map(({ key, principal }) => (
                        <Label key={key} variant="dialog" className="min-h-8 cursor-pointer">
                          <RadioGroupItem variant="dialog" value={key} />
                          {principal.type === 'bot' ? (
                            <ConnectionBotIcon botId={principal.id} />
                          ) : (
                            <ConnectionAgentIcon agent={principal.agent} />
                          )}
                          <span className="min-w-0 truncate">{principal.label}</span>
                        </Label>
                      ))}
                    </RadioGroup>
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </RadioGroup>
        {signsGhOut ? (
          <div data-gh-warning="" className="flex items-start gap-2 text-sm text-foreground">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden />
            <p>
              {t(
                'settings.connections.revoke.ghWarning',
                'This also signs out gh in your terminal. Git pushes, gh commands and every bot and agent using {{account}} on this computer stop working until you run gh auth login again.',
                { account: connection.accountLabel }
              )}
            </p>
          </div>
        ) : null}
        {error ? <DialogError>{error}</DialogError> : null}
        <DialogFooter>
          <DialogCancel />
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busy || refused || (level === 'principal' && !line)}
            onClick={submit}
          >
            <BusyButtonLabel busy={busy}>{confirmLabel()}</BusyButtonLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
