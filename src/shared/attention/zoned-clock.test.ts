import { describe, expect, it } from 'vitest'
import { instantOf } from './zoned-clock'

/** Minutes on the local calendar, as a wall clock reads them. */
const shows = (clock: string): number => Date.parse(`${clock}Z`) / 60_000
const utc = (instant: string): number => Date.parse(`${instant}Z`)

describe('a time on the wall', () => {
  it.each([
    ['America/New_York', '2026-02-18T03:00', '2026-02-18T08:00'],
    ['Asia/Kolkata', '2026-02-18T03:00', '2026-02-17T21:30'],
    ['America/New_York', '2026-03-08T01:59', '2026-03-08T06:59'],
    ['America/New_York', '2026-03-08T03:00', '2026-03-08T07:00']
  ])('is one moment in %s at %s', (zone, clock, moment) => {
    expect(instantOf(shows(clock), zone, 'first')).toBe(utc(moment))
    expect(instantOf(shows(clock), zone, 'last')).toBe(utc(moment))
  })

  // Where clocks go forward by an hour, and by half of one.
  it.each([
    ['America/New_York', '2026-03-08T02:00', '2026-03-08T07:00'],
    ['America/New_York', '2026-03-08T02:30', '2026-03-08T07:00'],
    ['America/New_York', '2026-03-08T02:59', '2026-03-08T07:00'],
    ['Europe/London', '2026-03-29T01:30', '2026-03-29T01:00'],
    ['Australia/Lord_Howe', '2026-10-04T02:15', '2026-10-03T15:30']
  ])('that a spring night skips in %s, as %s, is when it goes on', (zone, clock, moment) => {
    expect(instantOf(shows(clock), zone, 'first')).toBe(utc(moment))
    expect(instantOf(shows(clock), zone, 'last')).toBe(utc(moment))
  })

  it.each([
    ['America/New_York', '2026-11-01T01:30', '2026-11-01T05:30', '2026-11-01T06:30'],
    ['Europe/London', '2026-10-25T01:30', '2026-10-25T00:30', '2026-10-25T01:30'],
    ['Australia/Lord_Howe', '2026-04-05T01:45', '2026-04-04T14:45', '2026-04-04T15:15']
  ])('that an autumn night shows twice in %s, as %s, is either', (zone, clock, first, last) => {
    expect(instantOf(shows(clock), zone)).toBe(utc(first))
    expect(instantOf(shows(clock), zone, 'last')).toBe(utc(last))
  })
})
