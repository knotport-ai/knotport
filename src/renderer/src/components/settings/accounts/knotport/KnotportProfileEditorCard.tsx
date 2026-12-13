import { useId } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { CopyTextButton } from '@/components/clipboard/CopyTextButton'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { AvatarDescriptor } from '../../../../../../shared/conversations/people'
import { EditableProfileAvatar } from './EditableProfileAvatar'
import { sanitizeHandleInput, useKnotportProfileEditor } from './use-knotport-profile-editor'
import { StatusBadge } from '@/components/ui/status-badge'

export function KnotportProfileEditorCard(): React.JSX.Element | null {
  const t = useTranslate()
  const idPrefix = useId()
  const fieldId = (name: string): string => `${idPrefix}-${name}`
  const editor = useKnotportProfileEditor()

  if (!editor.cloud) {
    return null
  }

  const {
    cloud,
    profile,
    activeSaved,
    readyPeople,
    draft,
    errors,
    avatarDraft,
    avatarError,
    isUpdatingAvatar,
    isSaving,
    justSaved,
    isDirty,
    lockedUntil,
    systemTimeZone,
    updateField,
    handleRandomizeAvatar,
    handleUploadAvatarFile,
    handleRemoveUploadedAvatar,
    handleSave
  } = editor

  const currentAvatar: AvatarDescriptor = avatarDraft ??
    profile?.avatar ??
    activeSaved?.avatar ?? { source: 'generated', style: 'glass', seed: cloud.userId }

  const accountNumber =
    profile?.accountNumber ??
    (readyPeople?.myHandle && /^\d{9}$/.test(readyPeople.myHandle.replace(/^@/, ''))
      ? readyPeople.myHandle.replace(/^@/, '')
      : null)
  const publicHandle =
    draft.knotportId.trim() ||
    profile?.knotportId ||
    activeSaved?.knotportId ||
    readyPeople?.myHandle?.replace(/^@/, '') ||
    accountNumber ||
    null
  const email = profile?.primaryEmail ?? cloud.email

  const handleDescription = lockedUntil
    ? t(
        'settings.knotportAccount.handleLockedUntil',
        'Available to change again on {{date}}{{numberPart}}.',
        {
          date: lockedUntil,
          numberPart: accountNumber ? ` · Account number: ${accountNumber}` : ''
        }
      )
    : accountNumber
      ? t(
          'settings.knotportAccount.handleWithNumberHint',
          'Account number: {{number}} · Handles can be changed once a year.',
          { number: accountNumber }
        )
      : t(
          'settings.knotportAccount.handleCooldownHint',
          'Choose a public handle for People chat. Handles can be changed once a year.'
        )

  return (
    <SettingsGroup
      id="knotport-account-profile"
      title={t('settings.knotportAccount.profileTitle', 'Profile')}
      description={t(
        'settings.knotportAccount.profileDescription',
        'How you appear to contacts and teammates on Knotport.'
      )}
    >
      <div data-settings-row="" className="space-y-2 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <EditableProfileAvatar
              avatar={currentAvatar}
              fallbackSeed={cloud.userId}
              name={draft.displayName || email}
              disabled={isUpdatingAvatar || isSaving}
              isUpdating={isUpdatingAvatar}
              onRandomize={() => void handleRandomizeAvatar()}
              onUploadFile={(file) => void handleUploadAvatarFile(file)}
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold text-foreground">
                  {draft.displayName.trim() || email}
                </p>
                {profile?.primaryEmailVerified ? (
                  <StatusBadge tone="success">
                    <Check className="size-3" />
                    {t('settings.knotportAccount.verifiedBadge', 'Verified')}
                  </StatusBadge>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span className="truncate">{email}</span>
                {publicHandle ? (
                  <span className="inline-flex items-center gap-0.5 font-mono text-xs text-foreground/80">
                    @{publicHandle}
                    <CopyTextButton
                      text={`@${publicHandle}`}
                      label={t('people.card.copyId', 'Copy Knotport ID')}
                    />
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          {currentAvatar.source === 'uploaded' ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-remove-avatar=""
              disabled={isUpdatingAvatar || isSaving}
              onClick={() => void handleRemoveUploadedAvatar()}
            >
              {t('settings.knotportAccount.removeAvatar', 'Remove photo')}
            </Button>
          ) : null}
        </div>
        {isUpdatingAvatar ? (
          <span className="sr-only" aria-live="polite">
            {t('settings.knotportAccount.savingAvatar', 'Saving avatar…')}
          </span>
        ) : null}
        {avatarError ? (
          <p role="alert" className="text-xs text-destructive">
            {avatarError}
          </p>
        ) : null}
      </div>

      <SettingsRow
        label={t('settings.knotportAccount.displayNameLabel', 'Display name')}
        htmlFor={fieldId('display-name')}
        description={
          errors.displayName ? (
            <span className="text-destructive">{errors.displayName}</span>
          ) : undefined
        }
        control={
          <Input
            id={fieldId('display-name')}
            value={draft.displayName}
            maxLength={80}
            placeholder={t('settings.knotportAccount.displayNamePlaceholder', 'Your name')}
            aria-invalid={Boolean(errors.displayName) || undefined}
            onChange={(event) => updateField('displayName', event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleSave()
              }
            }}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.handleLabel', 'Knotport ID')}
        htmlFor={fieldId('knotport-id')}
        description={
          errors.knotportId ? (
            <span className="text-destructive">{errors.knotportId}</span>
          ) : (
            handleDescription
          )
        }
        control={
          <div className="relative flex w-64 max-w-full items-center">
            <span
              aria-hidden
              className="pointer-events-none absolute left-3 font-mono text-xs text-muted-foreground"
            >
              @
            </span>
            <Input
              id={fieldId('knotport-id')}
              variant="code"
              inset="leadingIcon"
              value={draft.knotportId}
              readOnly={Boolean(lockedUntil)}
              maxLength={30}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={
                accountNumber || t('settings.knotportAccount.handlePlaceholder', 'Choose a handle')
              }
              aria-invalid={Boolean(errors.knotportId) || undefined}
              onChange={(event) =>
                updateField('knotportId', sanitizeHandleInput(event.currentTarget.value))
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleSave()
                }
              }}
            />
          </div>
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.aboutLabel', 'About')}
        htmlFor={fieldId('about')}
        alignTop
        description={
          errors.about ? (
            <span className="text-destructive">{errors.about}</span>
          ) : (
            t('settings.knotportAccount.aboutDescription', 'Shown on your contact profile card.')
          )
        }
        control={
          <Textarea
            id={fieldId('about')}
            rows={2}
            value={draft.about}
            maxLength={280}
            placeholder={t('settings.knotportAccount.aboutPlaceholder', 'Add a short bio')}
            aria-invalid={Boolean(errors.about) || undefined}
            onChange={(event) => updateField('about', event.currentTarget.value)}
            className="min-h-16 w-64 max-w-full resize-y"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.websiteLabel', 'Website')}
        htmlFor={fieldId('website')}
        description={
          errors.website ? <span className="text-destructive">{errors.website}</span> : undefined
        }
        control={
          <Input
            id={fieldId('website')}
            type="url"
            inputMode="url"
            value={draft.website}
            maxLength={200}
            placeholder={t('settings.knotportAccount.websitePlaceholder', 'https://example.com')}
            aria-invalid={Boolean(errors.website) || undefined}
            onChange={(event) => updateField('website', event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleSave()
              }
            }}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.locationLabel', 'Location')}
        htmlFor={fieldId('location')}
        description={
          errors.location ? <span className="text-destructive">{errors.location}</span> : undefined
        }
        control={
          <Input
            id={fieldId('location')}
            value={draft.location}
            maxLength={120}
            placeholder={t('settings.knotportAccount.locationPlaceholder', 'San Francisco')}
            aria-invalid={Boolean(errors.location) || undefined}
            onChange={(event) => updateField('location', event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void handleSave()
              }
            }}
            className="w-64 max-w-full"
          />
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.timeZoneLabel', 'Time zone')}
        htmlFor={fieldId('time-zone')}
        description={
          errors.timeZone ? (
            <span className="text-destructive">{errors.timeZone}</span>
          ) : (
            t('settings.knotportAccount.timeZoneDescription', 'Local time zone: {{tz}}', {
              tz: systemTimeZone
            })
          )
        }
        control={
          <div className="flex w-64 max-w-full items-center gap-1.5">
            <Input
              id={fieldId('time-zone')}
              variant="code"
              value={draft.timeZone}
              maxLength={80}
              placeholder={systemTimeZone}
              aria-invalid={Boolean(errors.timeZone) || undefined}
              onChange={(event) => updateField('timeZone', event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleSave()
                }
              }}
              className="min-w-0 flex-1"
            />
            {draft.timeZone.trim() !== systemTimeZone ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => updateField('timeZone', systemTimeZone)}
              >
                {t('settings.knotportAccount.useLocalTz', 'Use local')}
              </Button>
            ) : null}
          </div>
        }
      />

      <SettingsRow
        label={t('settings.knotportAccount.saveChangesRowTitle', 'Profile changes')}
        description={
          errors.form ? (
            <span className="text-destructive">{errors.form}</span>
          ) : justSaved && !isDirty ? (
            <span className="inline-flex items-center gap-1 text-foreground/80">
              <Check className="size-3.5 text-status-success" />
              {t('settings.knotportAccount.changesSavedInline', 'All changes saved.')}
            </span>
          ) : (
            t(
              'settings.knotportAccount.saveChangesHint',
              'Updates your public profile across Knotport devices.'
            )
          )
        }
        control={
          <Button
            type="button"
            size="sm"
            data-save-profile=""
            disabled={isSaving || !isDirty}
            onClick={() => void handleSave()}
          >
            {isSaving ? <Loader2 className="animate-spin" /> : null}
            {isSaving
              ? t('settings.knotportAccount.savingChanges', 'Saving…')
              : t('settings.knotportAccount.saveChanges', 'Save changes')}
          </Button>
        }
      />
    </SettingsGroup>
  )
}
