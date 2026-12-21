import { openSystemHttpLink } from '@/lib/browser/navigation/http-link-routing'

const CLAUDE_USAGE_SETTINGS_URL = 'https://claude.ai/settings/usage'

/** Claude shows and redeems free limit resets only there and in its terminal; no session feed reports them. */
export function openClaudeUsageSettings(): void {
  void openSystemHttpLink(CLAUDE_USAGE_SETTINGS_URL)
}
