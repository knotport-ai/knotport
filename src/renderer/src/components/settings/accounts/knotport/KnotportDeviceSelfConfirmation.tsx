import { useEffect, useState, useSyncExternalStore } from 'react'
import { Loader2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { DeviceConfirmationFlow, DeviceConfirmationSnapshot } from './device-confirmation-flow'

function maskedEmail(email: string | null): string | null {
  const at = email?.lastIndexOf('@') ?? -1
  return email && at > 0 && at < email.length - 1
    ? `${Array.from(email)[0]}•••${email.slice(at)}`
    : null
}

function feedbackMessage(
  feedback: DeviceConfirmationSnapshot['feedback'],
  destination: string | null,
  t: Translate
): string | null {
  switch (feedback) {
    case 'accepted':
      return destination
        ? t(
            'settings.knotportAccount.selfConfirmRequestAccepted',
            'Code requested for {{email}}. Allow a few minutes and check your spam or junk folder if it doesn’t arrive.',
            { email: destination }
          )
        : t(
            'settings.knotportAccount.selfConfirmRequestAcceptedNoAddress',
            'Code requested. Allow a few minutes and check your spam or junk folder if it doesn’t arrive.'
          )
    case 'request-failed':
      return t(
        'settings.knotportAccount.selfConfirmRequestFailed',
        'Could not get a usable email code. Try requesting a new one.'
      )
    case 'confirm-failed':
      return t('settings.knotportAccount.selfConfirmFailed', 'Could not confirm this device.')
    case 'confirmed':
      return t('settings.knotportAccount.deviceConfirmed', 'Device confirmed')
    case 'invalid-code':
      return t(
        'settings.knotportAccount.selfConfirmInvalidCode',
        'That code is wrong or expired. Check the newest email or request a new code.'
      )
    case 'expired':
      return t(
        'settings.knotportAccount.selfConfirmExpired',
        'That code has expired. Request a new one.'
      )
    case 'superseded':
    case 'account-changed':
      return t(
        'settings.knotportAccount.selfConfirmChallengeChanged',
        'This code is no longer valid. Request a new one.'
      )
    case 'password-required':
      return t(
        'settings.knotportAccount.selfConfirmPasswordRequired',
        'Enter your account password.'
      )
    case 'invalid-password':
      return t('settings.knotportAccount.selfConfirmInvalidPassword', 'The password is incorrect.')
    case 'email-missing':
    case 'unavailable':
      return t(
        'settings.knotportAccount.selfConfirmTrustedDeviceOnly',
        'This device cannot be verified by email here yet. Confirm it from an already trusted device.'
      )
    case 'email-unavailable':
      return t(
        'settings.knotportAccount.selfConfirmEmailUnavailable',
        'Email codes are unavailable right now. Try again later.'
      )
    case 'rate-limited':
      return t(
        'settings.knotportAccount.selfConfirmRateLimited',
        'Too many attempts. Try again later.'
      )
    case null:
    case 'already-confirmed':
    case 'invalid-response':
      return null
  }
}

function DeviceProofForm({
  flow,
  state,
  verificationId,
  passwordSet,
  refreshing,
  sendButton
}: {
  flow: DeviceConfirmationFlow
  state: DeviceConfirmationSnapshot
  verificationId: string
  passwordSet: boolean
  refreshing: boolean
  sendButton: React.JSX.Element
}): React.JSX.Element {
  const t = useTranslate()
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const canConfirm =
    !refreshing &&
    !state.busy &&
    state.confirmWaitSeconds === 0 &&
    Boolean(code.trim()) &&
    (!passwordSet || Boolean(password))

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (canConfirm) {
          void flow.confirm({
            verificationId,
            verificationCode: code.trim(),
            ...(passwordSet ? { currentPassword: password } : {})
          })
        }
      }}
    >
      <Input
        value={code}
        onChange={(event) => setCode(event.target.value)}
        disabled={state.busy !== null}
        inputMode="numeric"
        autoComplete="one-time-code"
        spellCheck={false}
        maxLength={12}
        data-device-confirmation-code=""
        placeholder={t('settings.knotportAccount.selfConfirmCodePlaceholder', 'Email code')}
        aria-label={t('settings.knotportAccount.selfConfirmCodePlaceholder', 'Email code')}
        className="h-7 w-28"
      />
      {passwordSet ? (
        <Input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={state.busy !== null}
          autoComplete="current-password"
          data-device-confirmation-password=""
          placeholder={t(
            'settings.knotportAccount.selfConfirmPasswordPlaceholder',
            'Account password'
          )}
          aria-label={t(
            'settings.knotportAccount.selfConfirmPasswordPlaceholder',
            'Account password'
          )}
          className="h-7 w-44"
        />
      ) : null}
      <Button type="submit" size="xs" data-confirm-this-device="" disabled={!canConfirm}>
        {state.busy === 'confirming' ? <Loader2 className="animate-spin" /> : null}
        {t('settings.knotportAccount.selfConfirmAction', 'Confirm this device')}
      </Button>
      {sendButton}
    </form>
  )
}

/** Lets the account holder confirm the device they are on with a code from their own inbox. */
export function KnotportDeviceSelfConfirmation({
  email,
  passwordSet,
  flow,
  refreshing = false,
  onSecurityChanged
}: {
  email: string | null
  passwordSet: boolean
  flow: DeviceConfirmationFlow
  refreshing?: boolean
  onSecurityChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot)
  const destination = maskedEmail(email)
  const { busy, challenge, confirmWaitSeconds, feedback, sendWaitSeconds } = state
  const message = feedbackMessage(feedback, destination, t)
  const verified = feedback === 'confirmed'

  useEffect(() => {
    if (
      verified ||
      feedback === 'account-changed' ||
      feedback === 'superseded' ||
      feedback === 'email-missing'
    ) {
      onSecurityChanged()
    }
  }, [feedback, onSecurityChanged, verified])

  const sendButton = (
    <Button
      type="button"
      variant={challenge ? 'outline' : 'default'}
      size="xs"
      data-request-device-confirmation-code={challenge ? undefined : ''}
      disabled={refreshing || busy !== null || sendWaitSeconds > 0}
      onClick={() => void flow.send()}
    >
      {busy === 'sending' ? <Loader2 className="animate-spin" /> : null}
      {challenge
        ? t('settings.knotportAccount.selfConfirmResend', 'Send a new code')
        : t('settings.knotportAccount.selfConfirmSendCode', 'Email me a code')}
    </Button>
  )

  return (
    <div
      data-current-device-pending-review=""
      className="mb-2 flex items-start gap-2.5 rounded-md bg-muted/40 px-3 py-2.5"
    >
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-medium text-foreground">
            {t('settings.knotportAccount.selfConfirmTitle', 'Confirm this device')}
          </p>
          {!verified ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {email
                ? passwordSet
                  ? t(
                      'settings.knotportAccount.selfConfirmDescriptionPassword',
                      'Confirm this device here with your account password and an email code, or confirm it from an already trusted device.'
                    )
                  : t(
                      'settings.knotportAccount.selfConfirmDescription',
                      'Confirm this device here with an email code, or confirm it from an already trusted device.'
                    )
                : t(
                    'settings.knotportAccount.currentDevicePendingReviewNotice',
                    'This device is waiting for confirmation. Confirm it from an already trusted device, or add an email address to your account on knotport.com to verify it here.'
                  )}
            </p>
          ) : null}
        </div>
        {email && !verified ? (
          challenge ? (
            <DeviceProofForm
              key={`${challenge.verificationId}:${challenge.expiresAt}`}
              flow={flow}
              state={state}
              passwordSet={passwordSet}
              refreshing={refreshing}
              verificationId={challenge.verificationId}
              sendButton={sendButton}
            />
          ) : (
            sendButton
          )
        ) : null}
        {destination && !verified && feedback !== 'accepted' ? (
          <p className="text-xs text-muted-foreground">
            {t('settings.knotportAccount.selfConfirmEmailDestination', 'Email address: {{email}}', {
              email: destination
            })}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="text-xs text-muted-foreground">
            {message}
          </p>
        ) : null}
        {!verified && sendWaitSeconds > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.knotportAccount.selfConfirmSendWait',
              'Next code request in {{seconds}} s.',
              {
                seconds: sendWaitSeconds
              }
            )}
          </p>
        ) : null}
        {challenge && confirmWaitSeconds > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.knotportAccount.selfConfirmProofWait',
              'Try confirming again in {{seconds}} s.',
              {
                seconds: confirmWaitSeconds
              }
            )}
          </p>
        ) : null}
      </div>
    </div>
  )
}
