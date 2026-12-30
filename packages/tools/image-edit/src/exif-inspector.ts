import { isRecord } from '@tools/core';

export interface MetadataEntry {
  readonly label: string;
  readonly value: string;
  readonly sensitive?: boolean;
}
export interface InspectedMetadata {
  readonly hasMetadata: boolean;
  readonly hasGps: boolean;
  readonly orientation: number | null;
  readonly entries: readonly MetadataEntry[];
}

export const EMPTY_INSPECTED_METADATA: InspectedMetadata = {
  hasMetadata: false,
  hasGps: false,
  orientation: null,
  entries: [],
};

const DISPLAY_FIELDS: readonly (readonly [string, string, boolean?])[] = [
  ['Make', 'Camera Make'],
  ['Model', 'Camera Model'],
  ['Software', 'Software'],
  ['DateTimeOriginal', 'Captured'],
  ['CreateDate', 'Created'],
  ['Artist', 'Author', true],
  ['Copyright', 'Copyright'],
  ['LensModel', 'Lens'],
  ['ISO', 'ISO'],
  ['ExposureTime', 'Exposure'],
  ['FNumber', 'Aperture'],
];
const IGNORED_EXTRA = new Set(['Orientation', 'ImageWidth', 'ImageHeight']);

const formatTagValue = (v: unknown): string =>
  v instanceof Date
    ? v.toISOString().slice(0, 19).replace('T', ' ')
    : typeof v === 'number'
      ? Number.isInteger(v)
        ? String(v)
        : v.toFixed(4)
      : typeof v === 'string'
        ? v.trim().slice(0, 120)
        : Array.isArray(v)
          ? v.slice(0, 4).join(', ')
          : '';

export async function inspectImageMetadata(file: Blob): Promise<InspectedMetadata> {
  const exifr = await import('exifr');
  let parsed: unknown;
  let orientation: number | null = null;
  try {
    const orientP = exifr.orientation(file).catch(() => undefined);
    parsed = await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      xmp: true,
      icc: false,
      iptc: true,
    });
    const rawOrient = await orientP;
    if (typeof rawOrient === 'number' && Number.isFinite(rawOrient)) orientation = rawOrient;
  } catch {
    return EMPTY_INSPECTED_METADATA;
  }

  if (!isRecord(parsed)) {
    return { hasMetadata: orientation !== null, hasGps: false, orientation, entries: [] };
  }

  const entries: MetadataEntry[] = [];
  const { latitude: lat, longitude: lon } = parsed;
  const hasGps =
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon);
  if (hasGps) {
    entries.push({
      label: 'GPS Coordinates',
      value: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      sensitive: true,
    });
  }

  for (const [key, label, sensitive] of DISPLAY_FIELDS) {
    const value = formatTagValue(parsed[key]);
    if (value) entries.push({ label, value, sensitive });
  }

  if (entries.length === 0) {
    let extra = 0;
    for (const [k, v] of Object.entries(parsed)) {
      if (IGNORED_EXTRA.has(k)) continue;
      const value = formatTagValue(v);
      if (value) {
        entries.push({ label: k, value });
        if (++extra >= 8) break;
      }
    }
  }

  return {
    hasMetadata: entries.length > 0 || Object.keys(parsed).length > 0 || orientation !== null,
    hasGps,
    orientation,
    entries,
  };
}
