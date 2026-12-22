import { z } from 'zod'
import type { HubToolSpec } from './hub-tool-spec'

type JsonSchema = z.core.JSONSchema.JSONSchema

const isAnything = (schema: JsonSchema | boolean): boolean =>
  schema === true || (typeof schema === 'object' && Object.keys(schema).length === 0)

/** `undefined` has no JSON Schema, so an optional field's union says `anyOf: [string, anything]`. */
function withoutUndefinedMembers(schema: JsonSchema): void {
  const members = schema.anyOf?.filter((member) => !isAnything(member))
  if (!members || members.length === schema.anyOf?.length) {
    return
  }
  delete schema.anyOf
  const [only] = members
  if (members.length === 1 && typeof only === 'object') {
    Object.assign(schema, only)
  } else if (members.length > 1) {
    schema.anyOf = members
  }
}

function toJsonSchema(params: z.ZodObject, io: 'input' | 'output'): JsonSchema {
  return z.toJSONSchema(params, {
    target: 'draft-7',
    io,
    unrepresentable: 'any',
    override: ({ jsonSchema }) => withoutUndefinedMembers(jsonSchema)
  })
}

const schemas = new WeakMap<HubToolSpec, Record<string, unknown>>()

/**
 * The tool's params as JSON Schema. Types are read from the parsed side, since many fields take
 * anything and check it on the way in; which fields may be left out is read from the given side.
 */
export function hubToolInputSchema(tool: HubToolSpec): Record<string, unknown> {
  const known = schemas.get(tool)
  if (known) {
    return known
  }
  const params = tool.params()
  const { $schema: _schema, required: _required, ...parsed } = toJsonSchema(params, 'output')
  const optional = new Set(
    Object.entries(params.shape).flatMap(([field, schema]) =>
      z.safeParse(schema, undefined).success ? [field] : []
    )
  )
  const required = Object.keys(params.shape).filter((field) => !optional.has(field))
  const schema = {
    ...parsed,
    type: 'object',
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false
  }
  schemas.set(tool, schema)
  return schema
}
