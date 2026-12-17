// A Google setup card in a bot's chat, drawn from the bot's setup run rather than from the item, so
// every client shows it the same and it follows the run as the bot moves it.
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTranslate } from '@/i18n/use-translate'
import { useCardBot } from '@/lib/bot-catalog'
import {
  isNewestGoogleSetupCard,
  type GoogleSetupCardRef
} from '../../../../../../shared/google/google-setup-card'
import {
  GoogleSetupAccountCard,
  GoogleSetupPathCard,
  GoogleSetupServicesCard
} from './GoogleSetupChoiceCards'
import { GoogleSetupConnectCard, GoogleSetupConnectedCard } from './GoogleSetupConnectCards'
import { GoogleSetupProgressCard, GoogleSetupStepCard } from './GoogleSetupProgressCards'
import {
  GOOGLE_SETUP_STEPS,
  personDoesGoogleSetupStep,
  type GoogleSetupRun
} from '../../../../../../shared/google/google-setup-run'
import { googleSetupChoiceChangeable } from '../../../../../../shared/google/google-setup-card-view'
import type { Bot } from '../../../../../../shared/bot-types'
import { useGoogleSetupRun } from './google-setup-run-store'

export function GoogleSetupChatCard({
  card,
  fallback
}: {
  card: GoogleSetupCardRef
  /** The host's line, for a bot or run this window can't read. */
  fallback: string
}): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const { bot } = useCardBot(card.botId)
  const run = useGoogleSetupRun(bot ?? null, card.runId)
  if (!bot || !run) {
    return <p className="text-sm text-chat-foreground-faint">{fallback}</p>
  }
  if (run.id !== card.runId) {
    return (
      <p className="text-sm text-chat-foreground-faint">
        {t('bots.googleSetup.ended', 'This Google setup ended.')}
      </p>
    )
  }
  if (!isNewestGoogleSetupCard(run, card)) {
    return <p className="text-sm text-chat-foreground-faint">{fallback}</p>
  }
  return <CurrentSetup key={run.id} bot={bot} run={run} />
}

// The journal may be a page behind the host, or the owner may have answered on another device.
function CurrentSetup({ bot, run }: { bot: Bot; run: GoogleSetupRun }): React.JSX.Element {
  const [editing, setEditing] = useState<number | null>(null)
  const t = useTranslate()
  if (run.state === 'done') {
    return <GoogleSetupConnectedCard bot={bot} botName={bot.name} run={run} />
  }
  if (run.state === 'cancelled') {
    return (
      <p className="text-xs text-chat-foreground-faint">
        {t('bots.googleSetup.ended', 'This Google setup ended.')}
      </p>
    )
  }
  if (run.state === 'running') {
    const changeable = googleSetupChoiceChangeable(run)
    const changing =
      changeable && run.answers.path?.values[0] !== 'import' && editing === run.revision
    if (
      changing ||
      !run.answers.path ||
      (run.mode === 'unchosen' && run.answers.path.values[0] !== 'import')
    ) {
      return <GoogleSetupPathCard bot={bot} botName={bot.name} run={run} editing={changing} />
    }
    if (!run.answers.services && run.answers.path.values[0] !== 'import') {
      return (
        <GoogleSetupServicesCard
          bot={bot}
          run={run}
          onChangePath={changeable ? () => setEditing(run.revision) : undefined}
        />
      )
    }
    if (
      (run.accounts?.length ?? 0) > 1 &&
      !run.answers.account &&
      run.steps.account?.status !== 'done'
    ) {
      return <GoogleSetupAccountCard bot={bot} accounts={run.accounts ?? []} run={run} />
    }
    const step = GOOGLE_SETUP_STEPS.find((id) => {
      const status = run.steps[id]?.status
      return (
        id !== 'connect' &&
        (status === 'needs-user' || (status === 'active' && personDoesGoogleSetupStep(run, id)))
      )
    })
    if (step && !run.keyMissed) {
      return <GoogleSetupStepCard bot={bot} botName={bot.name} step={step} run={run} newest />
    }
    const client = run.steps.client?.status
    if (client === 'done' || client === 'skipped') {
      return <GoogleSetupConnectCard bot={bot} run={run} newest />
    }
  }
  return <GoogleSetupProgressCard bot={bot} botName={bot.name} run={run} newest />
}
