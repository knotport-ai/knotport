import * as z from 'zod'
import { Id, Version } from './collaboration-wire-models'
type RouteInput = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH'

export function http<I extends RouteInput, O>(
  input: z.ZodType<I>,
  output: z.ZodType<O>,
  method: HttpMethod,
  path: string
) {
  return { input, output, method, path }
}

export function local<I extends RouteInput, O>(input: z.ZodType<I>, output: z.ZodType<O>) {
  return { input, output, method: null, path: null }
}

export const page = <T>(item: z.ZodType<T>) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() })

export function collaborationRouteScope() {
  const pagination = {
    cursor: z.string().max(512).optional(),
    limit: z.number().int().min(1).max(100).optional()
  }
  const space = { spaceId: Id }
  const operation = { operationId: Id }
  const versioned = { ...operation, expectedVersion: Version }

  return { pagination, space, operation, versioned, spaces: '/spaces/:spaceId' }
}
