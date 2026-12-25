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

function formatTagValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 19).replace('T', ' ');
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(4);
  if (typeof value === 'string') return value.trim().slice(0, 120);
  if (Array.isArray(value)) return value.slice(0, 4).join(', ');
  return '';
}

const DISPLAY_FIELDS: readonly {
  readonly key: string;
  readonly label: string;
  readonly sensitive?: boolean;
}[] = [
  { key: 'Make', label: 'Camera Make' },
  { key: 'Model', label: 'Camera Model' },
  { key: 'Software', label: 'Software' },
  { key: 'DateTimeOriginal', label: 'Captured' },
  { key: 'CreateDate', label: 'Created' },
  { key: 'Artist', label: 'Author', sensitive: true },
  { key: 'Copyright', label: 'Copyright' },
  { key: 'LensModel', label: 'Lens' },
  { key: 'ISO', label: 'ISO' },
  { key: 'ExposureTime', label: 'Exposure' },
  { key: 'FNumber', label: 'Aperture' },
];

/**
 * Lazily loads `exifr` (~14 KB gz) on demand to inspect EXIF/GPS/XMP metadata locally.
 */
export async function inspectImageMetadata(file: Blob): Promise<InspectedMetadata> {
  const exifr = await import('exifr');
  let parsed: unknown;
  let orientation: number | null = null;
  try {
    const rawOrientationPromise = exifr.orientation(file).catch(() => undefined);
    parsed = await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      xmp: true,
      icc: false,
      iptc: true,
    });
    const rawOrientation = await rawOrientationPromise;
    if (typeof rawOrientation === 'number' && Number.isFinite(rawOrientation)) {
      orientation = rawOrientation;
    }
  } catch {
    return { hasMetadata: false, hasGps: false, orientation: null, entries: [] };
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return {
      hasMetadata: orientation !== null,
      hasGps: false,
      orientation,
      entries: [],
    };
  }

  const record: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    record[k] = v;
  }

  const entries: MetadataEntry[] = [];
  let hasGps = false;

  const lat = record.latitude;
  const lon = record.longitude;
  if (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon)
  ) {
    hasGps = true;
    entries.push({
      label: 'GPS Coordinates',
      value: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
      sensitive: true,
    });
  }

  for (const field of DISPLAY_FIELDS) {
    const formatted = formatTagValue(record[field.key]);
    if (formatted) {
      entries.push({
        label: field.label,
        value: formatted,
        sensitive: field.sensitive,
      });
    }
  }

  // Also capture any PNG text/other string keys if none of the standard EXIF tags matched
  if (entries.length === 0) {
    let extraCount = 0;
    for (const [k, v] of Object.entries(record)) {
      if (k === 'Orientation' || k === 'ImageWidth' || k === 'ImageHeight') continue;
      const formatted = formatTagValue(v);
      if (formatted) {
        entries.push({ label: k, value: formatted });
        extraCount += 1;
        if (extraCount >= 8) break;
      }
    }
  }

  return {
    hasMetadata: entries.length > 0 || Object.keys(record).length > 0 || orientation !== null,
    hasGps,
    orientation,
    entries,
  };
}
