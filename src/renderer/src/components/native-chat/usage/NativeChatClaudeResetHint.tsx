import { Trans } from 'react-i18next'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { openClaudeUsageSettings } from '@/lib/provider-accounts/claude-usage-settings-link'

export function NativeChatClaudeResetHint(): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="leading-relaxed text-chat-foreground-faint wrap-anywhere">
      <Trans
        i18n={i18n}
        defaults={t(
          'components.native-chat.usageLimitActions.claudeResetHint',
          '<usage>Check usage and free resets on claude.ai</usage>, or redeem one with <code>/limit-reset</code> in a Claude terminal.'
        )}
        components={{
          usage: (
            <button
              type="button"
              onClick={openClaudeUsageSettings}
              className="rounded-sm text-chat-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          ),
          code: <code className="font-mono text-chat-foreground" />
        }}
      />
    </p>
  )
}
