export const HOME_DESC =
  'Free, private, local-only browser tools for PDFs, images, documents, video, and encrypted links. Zero uploads, zero accounts, works offline.';

export const ABOUT_DESC =
  'How amrf/Tools runs 100% locally in your browser with zero accounts, zero analytics, strict CSP, and MIT open-source code.';

const HTML_OPEN_TAG_RE = /<html\b[^>]*>/i;
const HTML_TITLE_RE = /<title>[\s\S]*?<\/title>/;
const HTML_META_DESCRIPTION_RE = /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i;
const ESC = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
};

const escAttr = (s) => s.replace(/[&"<>]/g, (c) => ESC[c] ?? c);
const meta = (attr, key, val) => `<meta ${attr}="${key}" content="${escAttr(val)}">`;

export function replaceHtmlTitle(html, title) {
  if (!HTML_TITLE_RE.test(html)) throw new Error(`Expected <title> for "${title}"`);
  return html.replace(
    HTML_TITLE_RE,
    () => `<title>${title.replace(/[&<>]/g, (c) => ESC[c] ?? c)}</title>`,
  );
}

export function resolveRouteSeo({ route, canonicalUrl, siteName, tools, toolCopy }) {
  if (route === '/') {
    return {
      desc: HOME_DESC,
      schemaType: 'https://schema.org/WebSite',
      microdata: [
        meta('itemprop', 'name', siteName),
        `<link itemprop="url" href="${escAttr(canonicalUrl)}">`,
      ],
    };
  }
  if (route === '/about') {
    return { desc: ABOUT_DESC, schemaType: null, microdata: [] };
  }
  const tool = tools.find((entry) => entry.route === route);
  if (tool) {
    const desc = `${toolCopy[tool.id].summary}. Free, private, works offline — runs 100% locally in your browser with zero uploads.`;
    return {
      desc,
      schemaType: 'https://schema.org/WebApplication',
      microdata: [
        meta('itemprop', 'name', tool.name),
        meta('itemprop', 'description', desc),
        `<link itemprop="url" href="${escAttr(canonicalUrl)}">`,
        meta('itemprop', 'applicationCategory', 'UtilitiesApplication'),
        meta('itemprop', 'operatingSystem', 'Any'),
        meta('itemprop', 'isAccessibleForFree', 'true'),
      ],
    };
  }
  return { desc: HOME_DESC, schemaType: null, microdata: [] };
}

export function injectRouteHeadMeta(
  html,
  { route, title, origin, siteName, tools, toolCopy, fontHref = null },
) {
  const noIndex = route === '/404';
  const canonicalUrl = `${origin}${route}`;
  const ogImageUrl = `${origin}/og-image.png`;
  const { desc, schemaType, microdata } = resolveRouteSeo({
    route,
    canonicalUrl,
    siteName,
    tools,
    toolCopy,
  });
  const og = {
    type: 'website',
    site_name: siteName,
    title,
    description: desc,
    url: noIndex ? null : canonicalUrl,
    image: ogImageUrl,
    'image:width': '1200',
    'image:height': '630',
  };
  const tw = { card: 'summary_large_image', title, description: desc, image: ogImageUrl };

  const tags = [
    fontHref &&
      `<link rel="preload" as="font" type="font/woff2" crossorigin href="${escAttr(fontHref)}">`,
    meta('name', 'description', desc),
    noIndex
      ? meta('name', 'robots', 'noindex')
      : `<link rel="canonical" href="${escAttr(canonicalUrl)}">`,
    ...microdata,
    ...Object.entries(og).flatMap(([k, v]) => (v ? [meta('property', `og:${k}`, v)] : [])),
    ...Object.entries(tw).map(([k, v]) => meta('name', `twitter:${k}`, v)),
  ]
    .filter(Boolean)
    .join('');

  const withTitle = replaceHtmlTitle(html, title).replace(HTML_META_DESCRIPTION_RE, '');
  let withHtmlScope = withTitle;
  if (schemaType) {
    if (!HTML_OPEN_TAG_RE.test(withTitle)) throw new Error(`Expected <html> for "${route}"`);
    withHtmlScope = withTitle.replace(
      HTML_OPEN_TAG_RE,
      (openTag) => `${openTag.slice(0, -1)} itemscope itemtype="${schemaType}">`,
    );
  }
  if (!withHtmlScope.includes('</head>')) throw new Error(`Expected </head> for "${route}"`);
  return withHtmlScope.replace('</head>', () => `${tags}</head>`);
}

export function getRouteSourcePaths(route, toolPackagesByRoute) {
  if (route === '/') {
    return [
      'apps/web/src/pages/IndexPage.vue',
      'apps/web/src/index-copy.ts',
      'packages/core/src/tools.ts',
    ];
  }
  if (route === '/about') {
    return ['apps/web/src/pages/AboutPage.vue'];
  }
  const pkg = toolPackagesByRoute[route];
  return pkg ? [`packages/tools/${pkg}`] : [];
}

export function buildSitemapXml({ routes, origin, getLastMod }) {
  const urls = routes
    .map((route) => {
      const lastmod = getLastMod?.(route) ?? null;
      return `  <url><loc>${origin}${route}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
