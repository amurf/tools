export const SHELL_LAYER_ORDER_DECL =
  '@layer properties,base,components,utilities,bp-sm,bp-md,bp-lg,bp-xl,bp-2xl;';

const BREAKPOINT_LAYER_BY_REM = new Map([
  ['40rem', 'bp-sm'],
  ['48rem', 'bp-md'],
  ['64rem', 'bp-lg'],
  ['80rem', 'bp-xl'],
  ['96rem', 'bp-2xl'],
]);

const MEDIA_BREAKPOINT_RE = /^@media\s*\(\s*(?:min-width\s*:\s*|width\s*>=\s*)(\d+rem)\s*\)$/i;

/**
 * Finds the matching closing brace index for an opening `{` at `openIndex`,
 * skipping CSS strings and block comments so braces inside them never confuse parsing.
 * @param {string} css
 * @param {number} openIndex
 * @returns {number}
 */
function findMatchingBrace(css, openIndex) {
  let depth = 0;
  let i = openIndex;
  const len = css.length;
  while (i < len) {
    const ch = css[i];
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < len) {
        if (css[i] === '\\') {
          i += 2;
          continue;
        }
        if (css[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/**
 * Splits a CSS block body into top-level statements (at-rules and qualified rules).
 * @param {string} body
 * @returns {string[]}
 */
function splitTopLevelRules(body) {
  const rules = [];
  let i = 0;
  const len = body.length;

  while (i < len) {
    while (i < len && /\s/.test(body[i])) i++;
    if (i >= len) break;

    if (body[i] === '/' && body[i + 1] === '*') {
      const end = body.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }

    const start = i;
    let foundEnd = -1;
    while (i < len) {
      const ch = body[i];
      if (ch === '/' && body[i + 1] === '*') {
        const end = body.indexOf('*/', i + 2);
        if (end === -1) {
          i = len;
          break;
        }
        i = end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const quote = ch;
        i++;
        while (i < len) {
          if (body[i] === '\\') {
            i += 2;
            continue;
          }
          if (body[i] === quote) {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      if (ch === ';') {
        foundEnd = i + 1;
        i = foundEnd;
        break;
      }
      if (ch === '{') {
        const closeIdx = findMatchingBrace(body, i);
        if (closeIdx === -1) {
          foundEnd = len;
          i = len;
        } else {
          foundEnd = closeIdx + 1;
          i = foundEnd;
        }
        break;
      }
      i++;
    }
    const raw = body.slice(start, foundEnd === -1 ? len : foundEnd).trim();
    if (raw) rules.push(raw);
  }

  return rules;
}

/**
 * Lifts responsive breakpoint `@media` blocks out of `@layer utilities { ... }` into
 * ordered cascade layers (`bp-sm`, `bp-md`, `bp-lg`, `bp-xl`, `bp-2xl`) so lazily
 * loaded `workbench.css` base utilities (`.py-6`, `.hidden`, `.min-h-11`, etc.)
 * can never override earlier `app.css` responsive variants (`.sm\:py-12`, `.sm\:inline`,
 * `.md\:py-0`, etc.) regardless of stylesheet load order.
 *
 * @param {string} css
 * @returns {string}
 */
export function liftResponsiveUtilityLayers(css) {
  const out = [];
  let cursor = 0;
  let transformed = false;
  const utilitiesLayerRe = /@layer\s+utilities\s*\{/g;

  for (const match of css.matchAll(utilitiesLayerRe)) {
    const start = match.index;
    if (start < cursor) continue;
    const openBrace = start + match[0].length - 1;
    const closeBrace = findMatchingBrace(css, openBrace);
    if (closeBrace === -1) continue;

    out.push(css.slice(cursor, start));
    const inner = css.slice(openBrace + 1, closeBrace);
    const rules = splitTopLevelRules(inner);
    const baseRules = [];
    const liftedByLayer = new Map();

    for (const rule of rules) {
      const braceIdx = rule.indexOf('{');
      const prelude = braceIdx === -1 ? '' : rule.slice(0, braceIdx).trim();
      const bpMatch = MEDIA_BREAKPOINT_RE.exec(prelude);
      const bpLayer = bpMatch ? BREAKPOINT_LAYER_BY_REM.get(bpMatch[1].toLowerCase()) : undefined;
      if (bpLayer) {
        const list = liftedByLayer.get(bpLayer) ?? [];
        list.push(rule);
        liftedByLayer.set(bpLayer, list);
      } else {
        baseRules.push(rule);
      }
    }

    if (baseRules.length > 0) {
      out.push(`@layer utilities{${baseRules.join('')}}`);
    }
    for (const layerName of BREAKPOINT_LAYER_BY_REM.values()) {
      const layerRules = liftedByLayer.get(layerName);
      if (layerRules && layerRules.length > 0) {
        out.push(`@layer ${layerName}{${layerRules.join('')}}`);
      }
    }

    transformed = true;
    cursor = closeBrace + 1;
  }

  if (!transformed) {
    return css;
  }

  out.push(css.slice(cursor));
  const body = out.join('');
  return body.startsWith(SHELL_LAYER_ORDER_DECL) ? body : `${SHELL_LAYER_ORDER_DECL}${body}`;
}
