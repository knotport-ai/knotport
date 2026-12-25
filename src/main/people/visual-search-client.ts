// The account service's photo search, which a chat's SearchImage asks through this host. The
// service holds any provider keys and its own cache; this side sends a few words and reads strictly.
import {
  KP_UI_IMAGE_SEARCH_PATH,
  parseKpUiImageResult,
  type KpUiImageQuery,
  type KpUiImageResult
} from '../../shared/kp-ui/kp-ui-image-search'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-client'
import type { SyncAuth } from './people-sync-client'

type Call = (auth: SyncAuth, method: 'GET', path: string) => Promise<unknown>

/** An older service has no such route, and a photo is never worth an error. */
function routeMissing(error: KnotportCloudRequestError): boolean {
  return error.statusCode === 404 || error.statusCode === 405 || error.statusCode === 501
}

function waitOf(error: KnotportCloudRequestError): number {
  const seconds = 'retryAfterSeconds' in error ? error.retryAfterSeconds : null
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
    ? Math.min(Math.ceil(seconds), 3600)
    : 60
}

function missingFor(error: KnotportCloudRequestError): KpUiImageResult {
  if (routeMissing(error)) {
    return { found: false, reason: 'unavailable' }
  }
  if (error.statusCode === 429) {
    return { found: false, reason: 'rate_limited', retryAfterSeconds: waitOf(error) }
  }
  return { found: false, reason: error.errorCode ?? 'upstream_unavailable' }
}

export function visualSearchRoutes(call: Call) {
  const ask = async (auth: SyncAuth, { query, aspect }: KpUiImageQuery): Promise<unknown> => {
    const params = new URLSearchParams({ q: query, ...(aspect ? { aspect } : {}) })
    return call(auth, 'GET', `${KP_UI_IMAGE_SEARCH_PATH}?${params.toString()}`)
  }
  return {
    /** A 401 still throws, so the caller refreshes the token and asks again. */
    searchImage: async (auth: SyncAuth, query: KpUiImageQuery): Promise<KpUiImageResult> => {
      try {
        return parseKpUiImageResult(await ask(auth, query))
      } catch (error) {
        if (!(error instanceof KnotportCloudRequestError) || error.statusCode === 401) {
          throw error
        }
        // A service that knows no such shape still finds a photo of any shape.
        if (error.errorCode === 'invalid_aspect' && query.aspect !== null) {
          return visualSearchRoutes(call).searchImage(auth, { ...query, aspect: null })
        }
        return missingFor(error)
      }
    }
  }
}
