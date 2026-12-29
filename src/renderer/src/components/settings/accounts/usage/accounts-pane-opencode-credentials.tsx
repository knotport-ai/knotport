import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'
import { Label } from '../../../ui/label'
import { SwapLabel } from '../../../ui/swap-label'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { ForgetCredentialButton, SaveCredentialLabel } from './usage-credential-controls'

type CredentialStatus = boolean | 'loading' | 'unavailable'

/** Keeps late initial reads from replacing a completed credential mutation. */
export function OpenCodeGoCredentials({ onSaved }: { onSaved: () => void }): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState('')
  const [credentialStatus, setCredentialStatus] = useState<CredentialStatus>('loading')
  const [busy, setBusy] = useState(false)
  const statusReadGeneration = useRef(0)
  const configured = credentialStatus === true
  useEffect(() => {
    let active = true
    const generation = statusReadGeneration.current
    void window.api.opencodeGoCredentials.getStatus().then(
      (status) => {
        if (active && generation === statusReadGeneration.current) {
          setCredentialStatus(status.apiKeyConfigured)
        }
      },
      () => {
        if (active && generation === statusReadGeneration.current) {
          setCredentialStatus('unavailable')
        }
        console.error('Failed to load OpenCode Go credential status')
      }
    )
    return () => {
      active = false
    }
  }, [])

  const updateCredential = async (clear: boolean): Promise<void> => {
    setBusy(true)
    try {
      const status = clear
        ? await window.api.opencodeGoCredentials.clearApiKey()
        : await window.api.opencodeGoCredentials.saveApiKey(draft.trim())
      statusReadGeneration.current += 1
      setCredentialStatus(status.apiKeyConfigured)
      setDraft('')
      onSaved()
    } catch {
      toast.error(t('sessionHistory.settings.saveError', 'Could not save. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SearchableSetting
      title={t(
        'auto.components.settings.AccountsPane.opencodeGo.apiKey.9447604f08',
        'OpenCode Go API key'
      )}
      description={t(
        'auto.components.settings.AccountsPane.opencodeGo.apiKey.description',
        'Optional override. Knotport otherwise uses the key OpenCode saved when you ran /connect, then OPENCODE_API_KEY.'
      )}
      keywords={['opencode', 'go', 'api', 'key', 'connect', 'rate limit', 'status bar']}
      className="space-y-2 py-3"
    >
      <div className="flex items-center gap-2">
        <Label htmlFor="opencode-go-api-key">
          {t(
            'auto.components.settings.AccountsPane.opencodeGo.apiKey.label',
            'OpenCode Go API key'
          )}
        </Label>
        <SwapLabel
          active={
            typeof credentialStatus === 'string'
              ? credentialStatus
              : configured
                ? 'saved'
                : 'missing'
          }
          options={{
            loading: (
              <Badge variant="outline">
                {t('auto.components.settings.AccountsPane.opencodeGo.apiKey.checking', 'Checking…')}
              </Badge>
            ),
            unavailable: (
              <Badge variant="outline">
                {t(
                  'auto.components.settings.AccountsPane.opencodeGo.apiKey.unavailable',
                  'Status unavailable'
                )}
              </Badge>
            ),
            saved: (
              <Badge variant="secondary">
                {t('auto.components.settings.AccountsPane.73ea15f24b', 'Saved')}
              </Badge>
            ),
            missing: (
              <Badge variant="outline">
                {t('auto.components.settings.AccountsPane.23afe8f226', 'Not saved')}
              </Badge>
            )
          }}
        />
      </div>
      <div className="flex gap-2">
        <Input
          id="opencode-go-api-key"
          type="password"
          value={draft}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t(
            'auto.components.settings.AccountsPane.opencodeGo.apiKey.placeholder',
            'Leave blank to use the key saved by /connect or OPENCODE_API_KEY'
          )}
          spellCheck={false}
          className="flex-1"
        />
        <div className="flex shrink-0">
          <Button
            variant="outline"
            size="xs"
            busy={busy}
            disabled={!draft.trim()}
            onClick={() => void updateCredential(false)}
          >
            <SaveCredentialLabel
              saved={configured}
              saveLabel={t('auto.components.settings.AccountsPane.590a3130f9', 'Save')}
              replaceLabel={t('auto.components.settings.AccountsPane.f38b9cc4bd', 'Replace')}
            />
          </Button>
          <ForgetCredentialButton
            present={configured}
            disabled={busy}
            onClick={() => void updateCredential(true)}
          >
            {t('auto.components.settings.AccountsPane.b398b834c9', 'Clear')}
          </ForgetCredentialButton>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'auto.components.settings.AccountsPane.opencodeGo.apiKey.help',
          'Used for OpenCode Go usage in the status bar. The session cookie below is only needed for legacy console (OpenCode Black) accounts.'
        )}
      </p>
    </SearchableSetting>
  )
}
