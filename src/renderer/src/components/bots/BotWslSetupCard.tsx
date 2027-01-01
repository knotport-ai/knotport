// New bot's compact card while a picked WSL distro is set up as a host, and when that fails.
import React, { useState } from 'react'
import { Check, Circle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import { EmptyState } from '@/components/ui/EmptyState'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { cn } from '@/lib/class-names'
import { botWslSetupStepStates, type BotWslSetupStage } from './bot-wsl-setup-steps'
import type { BotWslSetupState } from './use-bot-wsl-setup'

function stepLabel(step: BotWslSetupStage, distro: string, t: Translate): string {
  switch (step) {
    case 'starting-distro':
      return t('bots.new.wslSetup.starting', 'Starting {{distro}}', { distro })
    case 'installing-server':
      return t('bots.new.wslSetup.installing', 'Installing Knotport’s server in ~/.knotport-remote')
    case 'connecting':
      return t('bots.new.wslSetup.connecting', 'Connecting')
    case 'finding-agents':
      return t('bots.new.wslSetup.findingAgents', 'Looking for agents in {{distro}}', { distro })
  }
}

const STEP_ICON = {
  done: <Check className="size-3.5 text-muted-foreground" aria-hidden />,
  active: <LoadingSpinner className="size-3.5" />,
  pending: <Circle className="size-2 text-muted-foreground/60" aria-hidden />
}

function SetupSteps({
  state
}: {
  state: Extract<BotWslSetupState, { phase: 'running' | 'finding-agents' }>
}) {
  const t = useTranslate()
  const name = state.distro.name
  const stage = state.phase === 'finding-agents' ? 'finding-agents' : state.stage
  const steps = botWslSetupStepStates(stage, state.distro.state === 'running')
  return (
    <ol className="mt-2 space-y-1 text-xs" aria-live="polite">
      {steps.map(({ step, state: stepState }) => (
        <li
          key={step}
          className={cn(
            'flex items-start gap-2',
            stepState === 'active' ? 'text-foreground' : 'text-muted-foreground',
            stepState === 'pending' && 'opacity-70'
          )}
        >
          <span className="flex h-4 w-3.5 shrink-0 items-center justify-center">
            {STEP_ICON[stepState]}
          </span>
          <span className="min-w-0">
            {stepLabel(step, name, t)}
            {step === 'installing-server' && stepState === 'active' ? (
              <span className="block text-2xs text-muted-foreground">
                {state.phase === 'running' && state.wait
                  ? state.wait
                  : t(
                      'bots.new.wslSetup.installingHint',
                      'The first time also downloads its Linux Node runtime.'
                    )}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ol>
  )
}

function FailedBody({
  state,
  onRetry,
  onChooseAnother
}: {
  state: Extract<BotWslSetupState, { phase: 'failed' }>
  onRetry: () => void
  onChooseAnother: () => void
}) {
  const t = useTranslate()
  const rawDetails = [state.message, state.detail].filter(Boolean).join('\n\n') || null
  const failure = describeLoadFailure(rawDetails, state.distro.name, t, {
    title: t('bots.new.wslSetup.failedTitle', 'Couldn’t set up {{distro}}', {
      distro: state.distro.name
    }),
    preserveTitle: true,
    genericDescription: t(
      'bots.new.wslSetup.failedGeneric',
      'Knotport’s server didn’t start in the distro. Details say what stopped it.'
    )
  })
  return (
    <EmptyState
      size="card"
      kind={failure.kind}
      title={failure.title}
      description={failure.description}
      details={failure.details}
      primaryAction={{ retry: true, onClick: onRetry }}
      secondaryAction={{
        label: t('bots.new.wslSetup.chooseAnother', 'Choose another computer'),
        tone: 'ghost',
        onClick: onChooseAnother
      }}
    />
  )
}

/** Folds open while a setup runs or failed, and folds away once the host's agents are known. */
export function BotWslSetupCard({
  state,
  onCancel,
  onRetry,
  onChooseAnother
}: {
  state: BotWslSetupState
  onCancel: () => void
  onRetry: () => void
  onChooseAnother: () => void
}): React.JSX.Element {
  const t = useTranslate()
  // The last setup stays drawn while the card folds, so it shrinks instead of blanking first.
  const [shown, setShown] = useState<Exclude<BotWslSetupState, { phase: 'idle' }> | null>(null)
  if (state.phase !== 'idle' && state !== shown) {
    setShown(state)
  }
  return (
    <Collapsible open={state.phase !== 'idle'}>
      <CollapsibleContent animation="height">
        {shown ? (
          <div data-bot-wsl-setup={shown.phase} className="rounded-lg bg-surface-inner px-3 py-2.5">
            {shown.phase === 'failed' ? (
              <FailedBody state={shown} onRetry={onRetry} onChooseAnother={onChooseAnother} />
            ) : (
              <div className="flex items-start gap-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {t('bots.new.wslSetup.title', 'Setting up {{distro}} as a host', {
                      distro: shown.distro.name
                    })}
                  </p>
                  <p className="text-2xs text-muted-foreground">
                    {t(
                      'bots.new.wslSetup.subtitle',
                      'About a minute the first time. Your Windows files and other distros aren’t touched.'
                    )}
                  </p>
                  <SetupSteps state={shown} />
                </div>
                {shown.phase === 'running' || shown.phase === 'finding-agents' ? (
                  <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
                    {t('bots.new.wslSetup.cancel', 'Cancel')}
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  )
}
