// Units `convert` knows, each as a factor to its kind's base unit. Exchange rates change by the
// minute, so currencies have no factor here: they convert only at a rate the block writes out.

type Kind = 'length' | 'mass' | 'volume' | 'speed' | 'area' | 'time' | 'data' | 'energy' | 'temp'
type Unit = readonly [kind: Kind, factor: number]

const UNITS: ReadonlyMap<string, Unit> = new Map<string, Unit>([
  ['mm', ['length', 0.001]],
  ['cm', ['length', 0.01]],
  ['m', ['length', 1]],
  ['km', ['length', 1000]],
  ['in', ['length', 0.0254]],
  ['ft', ['length', 0.3048]],
  ['yd', ['length', 0.9144]],
  ['mi', ['length', 1609.344]],
  ['nmi', ['length', 1852]],
  ['mg', ['mass', 0.001]],
  ['g', ['mass', 1]],
  ['kg', ['mass', 1000]],
  ['t', ['mass', 1e6]],
  ['oz', ['mass', 28.349523125]],
  ['lb', ['mass', 453.59237]],
  ['st', ['mass', 6350.29318]],
  ['ml', ['volume', 1]],
  ['l', ['volume', 1000]],
  ['tsp', ['volume', 4.92892159375]],
  ['tbsp', ['volume', 14.78676478125]],
  ['floz', ['volume', 29.5735295625]],
  ['cup', ['volume', 236.5882365]],
  ['pt', ['volume', 473.176473]],
  ['qt', ['volume', 946.352946]],
  ['gal', ['volume', 3785.411784]],
  ['m/s', ['speed', 1]],
  ['kmh', ['speed', 1000 / 3600]],
  ['mph', ['speed', 0.44704]],
  ['kn', ['speed', 1852 / 3600]],
  ['m2', ['area', 1]],
  ['km2', ['area', 1e6]],
  ['ha', ['area', 1e4]],
  ['ft2', ['area', 0.09290304]],
  ['acre', ['area', 4046.8564224]],
  ['ms', ['time', 0.001]],
  ['s', ['time', 1]],
  ['min', ['time', 60]],
  ['h', ['time', 3600]],
  ['d', ['time', 86_400]],
  ['wk', ['time', 604_800]],
  ['b', ['data', 1]],
  ['kb', ['data', 1e3]],
  ['mb', ['data', 1e6]],
  ['gb', ['data', 1e9]],
  ['tb', ['data', 1e12]],
  ['kib', ['data', 1024]],
  ['mib', ['data', 1024 ** 2]],
  ['gib', ['data', 1024 ** 3]],
  ['j', ['energy', 1]],
  ['kj', ['energy', 1000]],
  ['kcal', ['energy', 4184]],
  ['wh', ['energy', 3600]],
  ['kwh', ['energy', 3.6e6]],
  ['c', ['temp', 1]],
  ['f', ['temp', 1]],
  ['k', ['temp', 1]]
])

/** Names written out of habit for a unit above. */
const ALIASES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    m: ['meter', 'meters', 'metre', 'metres'],
    km: ['kilometer', 'kilometers', 'kilometre', 'kilometres'],
    cm: ['centimeter', 'centimeters'],
    mm: ['millimeter', 'millimeters'],
    in: ['inch', 'inches'],
    ft: ['foot', 'feet'],
    yd: ['yard', 'yards'],
    mi: ['mile', 'miles'],
    g: ['gram', 'grams'],
    kg: ['kilogram', 'kilograms', 'kgs'],
    t: ['tonne', 'tonnes'],
    oz: ['ounce', 'ounces'],
    lb: ['lbs', 'pound', 'pounds'],
    l: ['liter', 'liters', 'litre', 'litres'],
    ml: ['milliliter', 'milliliters'],
    gal: ['gallon', 'gallons'],
    'm/s': ['mps'],
    kmh: ['km/h', 'kph'],
    kn: ['knot', 'knots'],
    m2: ['sqm'],
    ft2: ['sqft'],
    acre: ['acres'],
    s: ['sec', 'second', 'seconds'],
    min: ['minute', 'minutes'],
    h: ['hr', 'hour', 'hours'],
    d: ['day', 'days'],
    wk: ['week', 'weeks'],
    c: ['°c', 'celsius'],
    f: ['°f', 'fahrenheit'],
    k: ['kelvin']
  }).flatMap(([unit, names]) => names.map((name): [string, string] => [name, unit]))
)

function unitNamed(name: string): readonly [string, Unit] | null {
  const key = name.trim().toLowerCase()
  const canonical = ALIASES.get(key) ?? key
  const unit = UNITS.get(canonical)
  return unit ? [canonical, unit] : null
}

function toKelvin(value: number, unit: string): number {
  return unit === 'c' ? value + 273.15 : unit === 'f' ? ((value - 32) * 5) / 9 + 273.15 : value
}

function fromKelvin(value: number, unit: string): number {
  return unit === 'c' ? value - 273.15 : unit === 'f' ? ((value - 273.15) * 9) / 5 + 32 : value
}

/** Twelve significant digits, which hides the noise of a double: 0.30479999999999996 is 0.3048. */
function significant(value: number): number | null {
  return Number.isFinite(value) ? Number(value.toPrecision(12)) : null
}

const CURRENCY = /^[A-Za-z]{3}$/

/** `value` in `from` as `to`; null across kinds, for unknown names, and for money without a rate. */
export function convertKpUiUnit(
  value: number,
  from: string,
  to: string,
  rate: number | null
): number | null {
  const source = unitNamed(from)
  const target = unitNamed(to)
  if (!source || !target) {
    const money = CURRENCY.test(from) && CURRENCY.test(to) && !source && !target
    if (!money) {
      return null
    }
    if (from.toLowerCase() === to.toLowerCase()) {
      return value
    }
    return rate !== null && rate > 0 ? significant(value * rate) : null
  }
  const [sourceName, [kind, sourceFactor]] = source
  const [targetName, [targetKind, targetFactor]] = target
  if (kind !== targetKind) {
    return null
  }
  if (kind === 'temp') {
    return significant(fromKelvin(toKelvin(value, sourceName), targetName))
  }
  return significant((value * sourceFactor) / targetFactor)
}
