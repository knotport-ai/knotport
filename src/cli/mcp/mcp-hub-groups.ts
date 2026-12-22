import {
  HUB_TOOL_GROUPS,
  isHubToolGroup,
  type HubToolGroup
} from '../../shared/mcp-hub/hub-tool-groups'
import { RuntimeClientError } from '../runtime/connection/types'

export function hubGroupFlag(value: string): HubToolGroup {
  if (!isHubToolGroup(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Unknown group "${value}". Choose from: ${HUB_TOOL_GROUPS.join(', ')}.`
    )
  }
  return value
}
