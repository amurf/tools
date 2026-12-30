/**
 * Canonical security & privacy header expectations shared by unit and E2E tests.
 */
export const REQUIRED_CSP_DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
];

export const REQUIRED_SECURITY_HEADERS = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'permissions-policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
  'x-content-type-options': 'nosniff',
};

export const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * Parses a Cloudflare Pages `_headers` file into ordered path rules.
 * Throws on malformed lines so misconfigured hosting headers fail fast.
 */
export function parseHeadersFile(content) {
  const rules = [];
  let current = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const isIndented = rawLine.startsWith(' ') || rawLine.startsWith('\t');
    if (!isIndented) {
      current = { pattern: trimmed, headers: [] };
      rules.push(current);
      continue;
    }

    if (!current) {
      throw new Error(`Header line found before any path pattern: "${rawLine}"`);
    }

    if (trimmed.startsWith('!')) {
      const detachName = trimmed.slice(1).trim();
      if (!detachName || detachName.includes(':') || /\s/.test(detachName)) {
        throw new Error(`Malformed header detach line: "${rawLine}"`);
      }
      current.headers.push([detachName, null]);
      continue;
    }

    const colonIndex = trimmed.indexOf(':');
    if (colonIndex <= 0) {
      throw new Error(`Malformed header line: "${rawLine}"`);
    }

    const name = trimmed.slice(0, colonIndex).trim();
    const value = trimmed.slice(colonIndex + 1).trim();
    current.headers.push([name, value]);
  }

  return rules;
}

function matchesPattern(pattern, pathname) {
  if (pattern === '/*') {
    return true;
  }
  if (pattern.endsWith('/*')) {
    return pathname.startsWith(pattern.slice(0, -1));
  }
  if (pattern.includes('*')) {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`).test(pathname);
  }
  return pathname === pattern;
}

/**
 * Computes effective HTTP response headers for a given URL pathname following
 * Cloudflare Pages `_headers` precedence (supporting `! Header-Name` detach
 * directives and case-insensitive header overrides).
 */
export function getHeadersForPath(rules, pathname) {
  const byLower = new Map();

  for (const rule of rules) {
    if (!matchesPattern(rule.pattern, pathname)) {
      continue;
    }
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      if (value === null) {
        byLower.delete(key);
      } else {
        byLower.set(key, [name, value]);
      }
    }
  }

  return Object.fromEntries(byLower.values());
}
