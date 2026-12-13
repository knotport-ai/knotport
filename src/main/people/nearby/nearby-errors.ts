import type { NearbyResult } from '../../../shared/conversations/nearby-people'
import { PeopleRequestError } from '../people-sync-client'
import { NearbyOffline } from './nearby-cloud'

export const OK = { ok: true } as const satisfies NearbyResult
export const UNAVAILABLE = { ok: false, error: 'unavailable' } as const satisfies NearbyResult
export const EXPIRED = { ok: false, error: 'expired' } as const satisfies NearbyResult
export const OFFLINE = { ok: false, error: 'offline' } as const satisfies NearbyResult

export function retryable(error: unknown): boolean {
  return (
    error instanceof NearbyOffline ||
    error instanceof TypeError ||
    (error instanceof PeopleRequestError && (error.statusCode === 429 || error.statusCode >= 500))
  )
}
