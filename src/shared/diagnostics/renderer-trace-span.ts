export type RendererTraceSpanAttributeValue = string | number | boolean | null

export type RendererTraceSpanAttributes = Record<string, RendererTraceSpanAttributeValue>

export type RendererTraceSpanEvent = {
  readonly name: string
  readonly offsetMs?: number
  readonly attributes?: RendererTraceSpanAttributes
}

export type RendererTraceSpanPayload = {
  readonly name: string
  readonly durationMs: number
  readonly attributes?: RendererTraceSpanAttributes
  readonly events?: readonly RendererTraceSpanEvent[]
}
