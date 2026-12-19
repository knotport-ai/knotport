import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ResourcesSnapshot } from './resources-snapshot'
import {
  FALLBACK_RESOURCES_SNAPSHOT,
  NATIVE_RESOURCES_SNAPSHOT
} from './resources-snapshot.fixture'

type JsonSchema = {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  anyOf?: JsonSchema[]
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  required?: string[]
}

/** A compact, order-stable outline of the wire shape: field → type, nested objects expanded. */
function outline(schema: JsonSchema): unknown {
  if (schema.anyOf) {
    const variants = schema.anyOf.map(outline)
    return variants.length === 1 ? variants[0] : variants
  }
  if (schema.properties) {
    const required = new Set(schema.required ?? [])
    return Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => [
        required.has(key) ? key : `${key}?`,
        outline(value)
      ])
    )
  }
  if (schema.items) {
    return [outline(schema.items)]
  }
  if (schema.enum) {
    return schema.enum.join('|')
  }
  if (schema.const !== undefined) {
    return schema.const
  }
  return schema.type
}

describe('ResourcesSnapshot', () => {
  it('keeps the wire shape agents and benchmarks read', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: z.toJSONSchema returns a JSON Schema object.
    const schema = z.toJSONSchema(ResourcesSnapshot) as JsonSchema
    const governor = {
      effectiveLimit: 'integer',
      configuredMax: 'integer',
      policyMode: 'static|adaptive',
      pressureState: 'off|unknown|steady|headroom|pressure|urgent',
      holdRemainingMs: 'integer',
      lastDecisionReason:
        'waiting|serious|critical|memoryCritical|lowPower|memory|cpu|battery|headroom|incomplete|steady|fixed|maximum|idle',
      queueDepth: 'integer'
    }
    expect(outline(schema)).toEqual({
      v: 1,
      timestamp: 'integer',
      host: {
        cpuBusyPct: ['number', 'null'],
        foregroundHeadroomPct: ['number', 'null'],
        ramUsedMiB: ['number', 'null'],
        ramTotalMiB: ['number', 'null'],
        swapUsedMiB: ['number', 'null'],
        memoryPressure: 'normal|warning|critical|unknown',
        diskFreeGiB: ['number', 'null'],
        diskTotalGiB: ['number', 'null'],
        source: 'native|fallback',
        stale: 'boolean',
        sampledAtMs: 'integer',
        threads: 'integer'
      },
      power: {
        source: 'ac|battery|unknown',
        chargePct: ['number', 'null'],
        remainingMinutes: ['number', 'null'],
        lowPowerMode: ['boolean', 'null'],
        thermal: 'nominal|fair|serious|critical|unknown',
        policyMode: 'ac-full|battery-eco|battery-low|sleep-paused|unknown'
      },
      providers: [
        {
          name: 'string',
          usedPercent: ['number', 'null'],
          ready: 'boolean',
          cooldown: [
            {
              reason: 'quota|throttle|start-failed|transient',
              until: 'integer',
              resetsAt: ['integer', 'null']
            },
            'null'
          ]
        }
      ],
      recentFailover: [{ from: 'string', at: 'integer' }, 'null'],
      slots: [
        {
          targetSlots: 'integer',
          maxActiveWorkers: 'integer',
          activeWorkers: 'integer',
          available: 'integer',
          queueDepth: 'integer',
          perAgentCap: 'integer',
          agents: [{ name: 'string', running: 'integer', available: 'integer' }],
          governor
        },
        'null'
      ]
    })
  })

  it('accepts native and headless fallback snapshots', () => {
    expect(ResourcesSnapshot.parse(NATIVE_RESOURCES_SNAPSHOT)).toEqual(NATIVE_RESOURCES_SNAPSHOT)
    expect(ResourcesSnapshot.parse(FALLBACK_RESOURCES_SNAPSHOT)).toEqual(
      FALLBACK_RESOURCES_SNAPSHOT
    )
  })

  it('refuses out-of-range readings and unknown sources', () => {
    const { host, power } = NATIVE_RESOURCES_SNAPSHOT
    for (const invalid of [
      { ...NATIVE_RESOURCES_SNAPSHOT, host: { ...host, cpuBusyPct: 120 } },
      { ...NATIVE_RESOURCES_SNAPSHOT, host: { ...host, source: 'socket' } },
      { ...NATIVE_RESOURCES_SNAPSHOT, power: { ...power, policyMode: 'turbo' } },
      { ...NATIVE_RESOURCES_SNAPSHOT, v: 2 },
      {
        ...NATIVE_RESOURCES_SNAPSHOT,
        providers: [{ name: '', usedPercent: 1, ready: true, cooldown: null }]
      }
    ]) {
      expect(ResourcesSnapshot.safeParse(invalid).success).toBe(false)
    }
  })
})
