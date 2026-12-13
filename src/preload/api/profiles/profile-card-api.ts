import type {
  BuildProfileCardWithAgentOptions,
  BuildProfileCardWithAgentResult,
  LocalAgentMarkdownScanResult,
  LocalProfileCard,
  SaveLocalProfileCardArgs
} from '../../../shared/knotport-profiles/local-profile-card'

export type ProfileCardApi = {
  scanLocalAgentMarkdown: () => Promise<LocalAgentMarkdownScanResult>
  buildWithAgent: (
    selectedSourceIds: string[],
    options?: BuildProfileCardWithAgentOptions
  ) => Promise<BuildProfileCardWithAgentResult>
  getLocalProfileCard: () => Promise<LocalProfileCard | null>
  saveLocalProfileCard: (args: SaveLocalProfileCardArgs) => Promise<LocalProfileCard>
  clearLocalProfileCard: () => Promise<void>
}
