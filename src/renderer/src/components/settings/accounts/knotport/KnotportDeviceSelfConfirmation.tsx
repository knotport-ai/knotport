import { useEffect, useRef, useState } from 'react'
import { Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  DeviceConfirmationCodeResult,
  DeviceConfirmationProof,
  DeviceProofConfirmationResult,
  PeopleResult
} from '../../../../../../shared/conversations/people'

export type DeviceSelfConfirmationRequests = {
  requestCode: () => Promise<PeopleResult<DeviceConfirmationCodeResult>>
  confirm: (proof: DeviceConfirmationProof) => Promise<PeopleResult<DeviceProofConfirmationResult>>
}

const desktopRequests: DeviceSelfConfirmationRequests = {
  requestCode: () => window.api.people.requestDeviceConfirmationCode(),
  confirm: (proof) => window.api.people.confirmDeviceWithProof(proof)
}

function failureMessage(result: PeopleResult<{ status: string }>, t: Translate): string {
  if (!result.ok) {
    return result.error.kind === 'rate-limited'
      ? t('settings.knotportAccount.selfConfirmRateLimited', 'Too many attempts. Try again later.')
      : t('settings.knotportAccount.selfConfirmFailed', 'Could not confirm this device.')
  }
  switch (result.value.status) {
    case 'invalid-code':
      return t(
        'settings.knotportAccount.selfConfirmInvalidCode',
        'That code is wrong or expired. Request a new one.'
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
    default:
      return t('settings.knotportAccount.selfConfirmFailed', 'Could not confirm this device.')
  }
}

/** Lets the account holder confirm the device they are on with a code from their own inbox. */
export function KnotportDeviceSelfConfirmation({
  email,
  passwordSet,
  onConfirmed,
  requests = desktopRequests,
  initialVerificationId = null
}: {
  email: string | null
  passwordSet: boolean
  onConfirmed: () => void
  requests?: DeviceSelfConfirmationRequests
  initialVerificationId?: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const [verificationId, setVerificationId] = useState<string | null>(initialVerificationId)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'sending' | 'confirming' | null>(null)
  const [canResend, setCanResend] = useState(true)
  const resendTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (resendTimer.current) {
        clearTimeout(resendTimer.current)
      }
    },
    []
  )

  const failed = (): string =>
    t('settings.knotportAccount.selfConfirmFailed', 'Could not confirm this device.')

  const sendCode = async (): Promise<void> => {
    if (busy || !canResend) {
      return
    }
    setBusy('sending')
    const result = await requests.requestCode().catch(() => null)
    setBusy(null)
    if (!result) {
      toast.error(failed())
      return
    }
    if (result.ok && result.value.status === 'already-confirmed') {
      onConfirmed()
      return
    }
    if (!result.ok || result.value.status !== 'sent') {
      toast.error(failureMessage(result, t))
      return
    }
    setVerificationId(result.value.verificationId)
    setCode('')
    setCanResend(false)
    resendTimer.current = setTimeout(
      () => setCanResend(true),
      result.value.retryAfterSeconds * 1000
    )
    toast.success(
      t('settings.knotportAccount.selfConfirmCodeSent', 'Code sent to {{email}}', {
        email: email ?? ''
      })
    )
  }

  const confirm = async (): Promise<void> => {
    if (busy || !verificationId || !code.trim() || (passwordSet && !password)) {
      return
    }
    setBusy('confirming')
    const result = await requests
      .confirm({
        verificationId,
        verificationCode: code.trim(),
        ...(passwordSet ? { currentPassword: password } : {})
      })
      .catch(() => null)
    setBusy(null)
    if (!result) {
      toast.error(failed())
      return
    }
    if (!result.ok || result.value.status !== 'confirmed') {
      toast.error(failureMessage(result, t))
      return
    }
    setPassword('')
    toast.success(t('settings.knotportAccount.deviceConfirmed', 'Device confirmed'))
    onConfirmed()
  }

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
          <p className="text-xs leading-relaxed text-muted-foreground">
            {email
              ? passwordSet
                ? t(
                    'settings.knotportAccount.selfConfirmDescriptionPassword',
                    'This device is waiting for confirmation. Confirm it here with your account password and a code we email to {{email}}, or confirm it from an already trusted device.',
                    { email }
                  )
                : t(
                    'settings.knotportAccount.selfConfirmDescription',
                    'This device is waiting for confirmation. Confirm it here with a code we email to {{email}}, or confirm it from an already trusted device.',
                    { email }
                  )
              : t(
                  'settings.knotportAccount.currentDevicePendingReviewNotice',
                  'This device is waiting for confirmation. Confirm it from an already trusted device, or add an email address to your account on knotport.com to verify it here.'
                )}
          </p>
        </div>
        {email && verificationId ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void confirm()
            }}
          >
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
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
            <Button
              type="submit"
              size="xs"
              data-confirm-this-device=""
              disabled={busy !== null || !code.trim() || (passwordSet && !password)}
            >
              {busy === 'confirming' ? <Loader2 className="animate-spin" /> : null}
              {t('settings.knotportAccount.selfConfirmAction', 'Confirm this device')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy !== null || !canResend}
              onClick={() => void sendCode()}
            >
              {busy === 'sending' ? <Loader2 className="animate-spin" /> : null}
              {t('settings.knotportAccount.selfConfirmResend', 'Send a new code')}
            </Button>
          </form>
        ) : email ? (
          <Button
            type="button"
            size="xs"
            data-request-device-confirmation-code=""
            disabled={busy !== null}
            onClick={() => void sendCode()}
          >
            {busy === 'sending' ? <Loader2 className="animate-spin" /> : null}
            {t('settings.knotportAccount.selfConfirmSendCode', 'Email me a code')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
