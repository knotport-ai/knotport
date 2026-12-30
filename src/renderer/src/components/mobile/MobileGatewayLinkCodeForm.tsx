import { Check, Copy } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  GATEWAY_LINK_CODE_PREFIX,
  GATEWAY_LINK_OFFER_COMMAND,
  GATEWAY_LINK_OFFER_LIFETIME_MS
} from '../../../../shared/gateway/gateway-link-offer'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import { Input } from '../ui/input'
import { cleanGatewayLinkCode, gatewayLinkCodeProblem } from './gateway-link-code-entry'
import type { GatewayActionError, RunGatewayAction } from './mobile-gateway-status'
import { TextWithCode } from './TextWithCode'

const SCHEME = 'wss://'
const PLACEHOLDER = '<your-gateway>'
const EXAMPLE = 'gateway.example.com'
const COPIED_MS = 1_500
const [COMMAND_START, COMMAND_ADDRESS] = GATEWAY_LINK_OFFER_COMMAND.split(/ (?=--address$)/)

function OfferCommand(): React.JSX.Element {
  const t = useTranslate()
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (copy !== 'copied') {
      return
    }
    const timer = setTimeout(() => setCopy('idle'), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copy])
  const copied = copy === 'copied'
  return (
    <>
      <div className="flex items-center gap-2 rounded-[9px] bg-modal-tonal-surface py-2.5 pr-2 pl-3">
        <code className="min-w-0 flex-1 font-mono text-xs leading-5 select-text">
          <span className="inline-block">{COMMAND_START}</span>{' '}
          <span className="inline-block">
            {COMMAND_ADDRESS} {SCHEME}
            <span className="text-muted-foreground">{PLACEHOLDER}</span>
          </span>
        </code>
        <Button
          type="button"
          variant="ghost-muted"
          size="toolbar"
          aria-label={
            copied ? undefined : t('components.mobile.gateways.design.copyCommand', 'Copy command')
          }
          onClick={() =>
            void window.api.ui
              .writeClipboardText(`${GATEWAY_LINK_OFFER_COMMAND} ${SCHEME}${PLACEHOLDER}`)
              .then(
                () => setCopy('copied'),
                () => setCopy('failed')
              )
          }
        >
          {copied ? (
            <Check className="size-3.5 text-status-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
          <span className={copied ? 'text-status-success' : undefined}>
            {copied
              ? t('components.mobile.gateways.design.copied', 'Copied')
              : t('components.mobile.gateways.design.copy', 'Copy')}
          </span>
        </Button>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? t('components.mobile.gateways.design.copied', 'Copied') : ''}
      </span>
      {copy === 'failed' ? (
        <p className="text-xs text-destructive" role="alert">
          {t(
            'components.mobile.gateways.design.copyFailed',
            'Couldn’t copy. Select the command and copy it yourself.'
          )}
        </p>
      ) : null}
      <p className="text-xs leading-relaxed text-muted-foreground">
        <TextWithCode
          text={t(
            'components.mobile.gateways.design.codeReplace',
            'Replace {{placeholder}} with the gateway’s public address, such as {{example}}.',
            { placeholder: PLACEHOLDER, example: EXAMPLE }
          )}
          codes={[PLACEHOLDER, EXAMPLE]}
        />
      </p>
    </>
  )
}

function StepNumber({ children }: { children: number }): React.JSX.Element {
  return (
    <span
      className="mr-2 grid size-[18px] shrink-0 place-items-center rounded-full text-[11px] leading-none text-muted-foreground tabular-nums bg-modal-tonal-surface-active"
      aria-hidden="true"
    >
      {children}
    </span>
  )
}

/** Links a gateway already running on the person's server: the command that prints a code, then the code. */
export function MobileGatewayLinkCodeForm({
  busy,
  error,
  activateNew,
  addedNote,
  run,
  onBack
}: {
  busy: boolean
  error: GatewayActionError | null
  activateNew: boolean
  addedNote: string
  run: RunGatewayAction
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const noteId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [entry, setEntry] = useState('')
  const [refused, setRefused] = useState(false)
  const problem = gatewayLinkCodeProblem(entry)
  // An address is worth pointing out at once; anything else may still be on its way in.
  const shownProblem = entry && (refused || problem === 'address') ? problem : null
  const message =
    shownProblem === 'address'
      ? t(
          'components.mobile.gateways.design.codeLooksLikeAddress',
          'That’s an address, not a link code. Run the command above to get a code.'
        )
      : shownProblem === 'not-a-code'
        ? t(
            'components.mobile.gateways.failure.invalidCode',
            'That isn’t a complete link code. Copy the whole line that starts with {{prefix}}',
            { prefix: GATEWAY_LINK_CODE_PREFIX }
          )
        : (error?.text ?? null)

  useEffect(() => {
    if (error && !busy) {
      input.current?.select()
    }
  }, [error, busy])

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || !entry) {
          return
        }
        if (problem !== null) {
          setRefused(true)
          input.current?.select()
          return
        }
        void run(
          { action: 'join', code: entry, activate: activateNew },
          t(
            'components.mobile.gateways.joinFailed',
            'Couldn’t reach that gateway. Check that it’s running and that this computer can reach its address, then try again.'
          ),
          { routeChanged: activateNew, message: addedNote }
        )
      }}
    >
      <div className="space-y-2">
        <p className="flex items-center text-[13px] font-medium">
          <StepNumber>{1}</StepNumber>
          {t(
            'components.mobile.gateways.design.codeStepRun',
            'On the server that runs the gateway, run'
          )}
        </p>
        <OfferCommand />
      </div>
      <div className="space-y-2">
        <label className="flex items-center text-[13px] font-medium" htmlFor={fieldId}>
          <StepNumber>{2}</StepNumber>
          {t('components.mobile.gateways.design.codeStepPaste', 'Paste the code it prints')}
        </label>
        <Input
          ref={input}
          id={fieldId}
          value={entry}
          autoFocus
          disabled={busy}
          onChange={(event) => {
            setEntry(cleanGatewayLinkCode(event.target.value))
            setRefused(false)
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-invalid={message !== null}
          aria-describedby={noteId}
          placeholder={t('components.mobile.gateways.codeExample', 'knotport-gateway-link:…')}
        />
        {message ? (
          <p className="text-xs leading-relaxed text-destructive" role="alert">
            {message}
          </p>
        ) : null}
        <p id={noteId} className="text-xs leading-relaxed text-muted-foreground">
          {t(
            'components.mobile.gateways.design.codeLifetime',
            'Codes work once and expire after {{minutes}} minutes.',
            { minutes: GATEWAY_LINK_OFFER_LIFETIME_MS / 60_000 }
          )}
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onBack}>
          {t('components.mobile.gateways.design.back', 'Back')}
        </Button>
        <Button
          type="submit"
          disabled={!entry}
          busy={busy}
          busyLabel={t('components.mobile.gateways.connecting', 'Connecting…')}
        >
          {activateNew
            ? t('components.mobile.gateways.design.connect', 'Connect')
            : t('components.mobile.gateways.management.saveGateway', 'Save gateway')}
        </Button>
      </DialogFooter>
    </form>
  )
}
