# Knotport v0.1.1 for Apple silicon Macs

## Upgrade from v0.1.0

Install the new disk image manually. The original v0.1.0 build cannot discover this release. Starting with v0.1.1, Knotport checks the official stable release on startup when due and once a day. You can turn background checks off and still check manually.

Select the update action to download the matching archive. Knotport checks the archive, waits for active work, saves drafts and session state, and restarts to install. A direct disk image download is available when in-app installation is unavailable.

## Changes to review before upgrading

- Superagent is the only built-in starter. The previous default assistant keeps its identity. The upgrade removes the two built-in demos, Ask me anything and Remember anything, including their existing workspaces. Save anything you need from those demos before upgrading. Custom bots with the same names are retained.
- Home Chat opens by default. History groups previous Home chats with their own workers. Chat actions float in the upper right and empty chats offer suggestions.
- Task prompts, split panes and model lists have improved layout. The menu bar shows a count next to the icon. The app rail stays visible by default.
- The desktop preserves owner permissions across queued turns and worker handoffs. Workspace creation, model discovery, GitHub CLI access and Claude Code sign-in refresh include fixes.
- Device verification handles resend delays, invalid or replaced codes and failed delivery requests. A trusted device remains an alternative. In a direct chat, a bot can introduce the owner using details already shared with the recipient.
