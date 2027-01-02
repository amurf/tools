import {
  RESUME_SECTION_LABELS,
  normalizeSafeExternalUrl,
  preNormalizePastedBullets,
  type ResumeDensity,
  type ResumeDocument,
  type ResumePageSize,
  type ResumeSectionKey,
  type ResumeTemplateId,
} from './resume-schema.ts';

export type ResumeFontVariant = 'regular' | 'bold' | 'italic';
export type ResumeFontFamily = 'serif' | 'sans';
export type ResumeTextTone = 'primary' | 'secondary' | 'muted';

export type ResumeTextRole =
  | 'name'
  | 'headline'
  | 'contact'
  | 'section-heading'
  | 'entry-title'
  | 'entry-subtitle'
  | 'entry-meta'
  | 'body'
  | 'bullet';

export type TextWidthMeasurer = (t: string, sz: number, v: ResumeFontVariant) => number;
export interface PageDimensionPt {
  readonly width: number;
  readonly height: number;
}

export const PAGE_DIMENSIONS_PT: Readonly<Record<ResumePageSize, PageDimensionPt>> = {
  letter: { width: 612, height: 792 },
  a4: { width: 595.28, height: 841.89 },
};

export interface PlannedTextOp {
  readonly type: 'text';
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly fontSize: number;
  readonly variant: ResumeFontVariant;
  readonly tone: ResumeTextTone;
  readonly role: ResumeTextRole;
  readonly sectionKey?: ResumeSectionKey;
  readonly linkUrl?: string;
  readonly linkWidth?: number;
}

export interface PlannedRuleOp {
  readonly type: 'rule';
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly thickness: number;
  readonly tone: 'strong' | 'subtle';
}

export type PlannedDrawOp = PlannedTextOp | PlannedRuleOp;
export interface PreviewContactToken {
  readonly text: string;
  readonly href?: string;
}

export type PreviewBlock =
  | {
      readonly kind: 'header';
      readonly fullName: string;
      readonly headline: string;
      readonly contactTokens: readonly PreviewContactToken[];
    }
  | {
      readonly kind: 'section-heading';
      readonly sectionKey: ResumeSectionKey;
      readonly title: string;
    }
  | { readonly kind: 'paragraph'; readonly text: string }
  | {
      readonly kind: 'entry-header';
      readonly primary: string;
      readonly secondary: string;
      readonly metaRight: string;
      readonly subtitleLeft: string;
      readonly subtitleRight: string;
      readonly href?: string;
    }
  | { readonly kind: 'bullet'; readonly text: string }
  | { readonly kind: 'skill-row'; readonly category: string; readonly itemsText: string };

export interface PlannedResumePage {
  readonly pageNumber: number;
  readonly ops: readonly PlannedDrawOp[];
  readonly previewBlocks: readonly PreviewBlock[];
}

export interface ResumeLayoutPlan {
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly fontFamily: ResumeFontFamily;
  readonly template: ResumeTemplateId;
  readonly pageSize: ResumePageSize;
  readonly density: ResumeDensity;
  readonly pages: readonly PlannedResumePage[];
}

export interface PlanResumeLayoutOptions {
  readonly measureTextWidth?: TextWidthMeasurer;
  readonly normalizeText?: (text: string) => string;
}

interface ResumeTemplateSpec {
  readonly fontFamily: 'serif' | 'sans';
  readonly centered: boolean;
  readonly mx: number;
  readonly my: number;
  readonly nameSz: number;
  readonly headSz: number;
  readonly contactSz: number;
  readonly secSz: number;
  readonly titleSz: number;
  readonly bodySz: number;
  readonly lh: number;
  readonly secGap: number;
  readonly ruleGap: number;
  readonly entryGap: number;
  readonly bulletGap: number;
  readonly bulletIndent: number;
}

const TEMPLATE_SPEC: Readonly<Record<ResumeTemplateId, ResumeTemplateSpec>> = {
  classic: {
    fontFamily: 'serif',
    centered: true,
    mx: 52,
    my: 46,
    nameSz: 19,
    headSz: 10.5,
    contactSz: 9.2,
    secSz: 10.5,
    titleSz: 10.2,
    bodySz: 9.8,
    lh: 1.32,
    secGap: 13,
    ruleGap: 6,
    entryGap: 7.5,
    bulletGap: 2.5,
    bulletIndent: 12,
  },
  minimal: {
    fontFamily: 'sans',
    centered: false,
    mx: 50,
    my: 46,
    nameSz: 19.5,
    headSz: 10.5,
    contactSz: 8.8,
    secSz: 9.2,
    titleSz: 10,
    bodySz: 9.5,
    lh: 1.34,
    secGap: 14,
    ruleGap: 6.5,
    entryGap: 8,
    bulletGap: 2.8,
    bulletIndent: 12,
  },
  compact: {
    fontFamily: 'sans',
    centered: false,
    mx: 38,
    my: 34,
    nameSz: 16.5,
    headSz: 9.5,
    contactSz: 8.4,
    secSz: 8.8,
    titleSz: 9.4,
    bodySz: 8.9,
    lh: 1.24,
    secGap: 9.5,
    ruleGap: 4.5,
    entryGap: 5.2,
    bulletGap: 1.8,
    bulletIndent: 10,
  },
};
const DENSITY_MULT: Readonly<Record<ResumeDensity, readonly [number, number]>> = {
  compact: [0.86, 0.94],
  standard: [1, 1],
  relaxed: [1.18, 1.08],
};

function getMetrics(template: ResumeTemplateId, density: ResumeDensity) {
  const t = TEMPLATE_SPEC[template];
  const [s, lhS] = DENSITY_MULT[density];
  const isC = template === 'compact';
  const mxS = isC ? (density === 'relaxed' ? 1.12 : 1) : density === 'compact' ? 0.88 : 1;
  const myS = isC
    ? density === 'relaxed'
      ? 1.15
      : 1
    : density === 'compact'
      ? 0.85
      : density === 'relaxed'
        ? 1.08
        : 1;
  return {
    fontFamily: t.fontFamily,
    centered: t.centered,
    mx: Math.round(t.mx * mxS),
    my: Math.round(t.my * myS),
    nameSz: t.nameSz,
    headSz: t.headSz,
    contactSz: t.contactSz,
    secSz: t.secSz,
    titleSz: t.titleSz,
    bodySz: t.bodySz,
    lh: t.lh * lhS,
    secGap: t.secGap * s,
    ruleGap: t.ruleGap * s,
    entryGap: t.entryGap * s,
    bulletGap: t.bulletGap * s,
    bulletIndent: t.bulletIndent,
  };
}

export function estimateStandardTextWidth(
  text: string,
  fontSize: number,
  variant: ResumeFontVariant,
): number {
  let units = 0;
  for (const ch of text) {
    if (ch === ' ' || "ilI1.,:;'|!()[]".includes(ch)) units += 0.28;
    else if ('fjtfr'.includes(ch)) units += 0.34;
    else if ('mwMW@%&'.includes(ch)) units += 0.78;
    else if (ch >= 'A' && ch <= 'Z') units += 0.64;
    else units += 0.51;
  }
  return units * fontSize * (variant === 'bold' ? 1.06 : 1);
}

export function wrapTextLines(
  rawText: string,
  maxWidth: number,
  fontSize: number,
  variant: ResumeFontVariant,
  measure: TextWidthMeasurer,
): string[] {
  const safeMax = Math.max(40, maxWidth);
  const out: string[] = [];
  for (const para of rawText.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    let line = '';
    for (const word of trimmed.split(/\s+/)) {
      const cand = line ? `${line} ${word}` : word;
      if (measure(cand, fontSize, variant) <= safeMax) {
        line = cand;
        continue;
      }
      if (line) {
        out.push(line);
        line = '';
      }
      if (measure(word, fontSize, variant) <= safeMax) {
        line = word;
      } else {
        let cur = '';
        for (const ch of word) {
          const next = cur + ch;
          if (cur && measure(next, fontSize, variant) > safeMax) {
            out.push(cur);
            cur = ch;
          } else {
            cur = next;
          }
        }
        line = cur;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

interface ContactSeg {
  readonly text: string;
  readonly linkUrl?: string;
}
interface EntryItem {
  readonly primary: string;
  readonly metaRight: string;
  readonly subLeft: string;
  readonly subRight: string;
  readonly subRightV?: ResumeFontVariant;
  readonly href?: string;
  readonly bullets?: readonly string[];
  readonly hasSubEst: boolean;
}

const stripUrl = (u: string): string =>
  u
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');

function buildContacts(doc: ResumeDocument, clean: (t: string) => string): ContactSeg[] {
  const { basics: b } = doc;
  const segs: ContactSeg[] = [];
  const loc = clean(b.location).trim();
  const email = clean(b.email).trim();
  const phone = clean(b.phone).trim();
  const site = clean(b.website).trim();
  if (loc) segs.push({ text: loc });
  if (email) {
    segs.push({
      text: email,
      linkUrl: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : undefined,
    });
  }
  if (phone) segs.push({ text: phone });
  if (site)
    segs.push({ text: stripUrl(site), linkUrl: normalizeSafeExternalUrl(b.website) ?? undefined });
  for (const link of b.links) {
    const url = link.url.trim();
    const display = clean(link.label).trim() || stripUrl(clean(url));
    if (display) segs.push({ text: display, linkUrl: normalizeSafeExternalUrl(url) ?? undefined });
  }
  return segs;
}

export function planResumeLayout(
  doc: ResumeDocument,
  options: PlanResumeLayoutOptions = {},
): ResumeLayoutPlan {
  const measure = options.measureTextWidth ?? estimateStandardTextWidth;
  const normalize = options.normalizeText ?? preNormalizePastedBullets;
  const clean = (t: string): string => normalize(preNormalizePastedBullets(t));
  const dims = PAGE_DIMENSIONS_PT[doc.pageSize];
  const m = getMetrics(doc.template, doc.density);
  const contentW = dims.width - m.mx * 2;
  const bodyH = m.bodySz * m.lh;
  const titleH = m.titleSz * m.lh;
  const headingTotalH = m.secSz + 4 + m.ruleGap;

  const pages: { pageNumber: number; ops: PlannedDrawOp[]; previewBlocks: PreviewBlock[] }[] = [];
  let cursorY = dims.height - m.my;
  let activeSec: ResumeSectionKey | undefined;

  const startPage = () => {
    pages.push({ pageNumber: pages.length + 1, ops: [], previewBlocks: [] });
    cursorY = dims.height - m.my;
  };
  startPage();

  const curPage = () => {
    const p = pages[pages.length - 1];
    if (!p) throw new Error('Layout cursor has no active page.');
    return p;
  };
  const atTop = () => curPage().ops.length === 0;
  const ensureSpace = (h: number) => {
    if (!atTop() && cursorY - h < m.my) startPage();
  };
  const pushPreview = (b: PreviewBlock) => curPage().previewBlocks.push(b);
  const drawRule = (y: number, thickness: number, tone: 'strong' | 'subtle') =>
    curPage().ops.push({ type: 'rule', x1: m.mx, x2: m.mx + contentW, y, thickness, tone });
  const drawText = (
    x: number,
    y: number,
    text: string,
    role: ResumeTextRole,
    o?: {
      size?: number;
      v?: ResumeFontVariant;
      tone?: ResumeTextTone;
      linkUrl?: string;
      linkWidth?: number;
    },
  ) =>
    curPage().ops.push({
      type: 'text',
      x,
      y,
      text,
      fontSize: o?.size ?? m.bodySz,
      variant: o?.v ?? 'regular',
      tone: o?.tone ?? 'primary',
      role,
      sectionKey: activeSec,
      linkUrl: o?.linkUrl,
      linkWidth: o?.linkWidth,
    });

  const fullName = clean(doc.basics.fullName).trim();
  const headline = clean(doc.basics.headline).trim();
  const contacts = buildContacts(doc, clean);

  const emitCentered = (
    text: string,
    size: number,
    v: ResumeFontVariant,
    tone: ResumeTextTone,
    role: ResumeTextRole,
    step: number,
  ) => {
    for (const line of wrapTextLines(text, contentW, size, v, measure)) {
      const x = m.centered ? m.mx + Math.max(0, (contentW - measure(line, size, v)) / 2) : m.mx;
      drawText(x, cursorY - size, line, role, { size, v, tone });
      cursorY -= size * step;
    }
  };

  if (fullName || headline || contacts.length > 0) {
    pushPreview({
      kind: 'header',
      fullName,
      headline,
      contactTokens: contacts.map((s) => ({ text: s.text, href: s.linkUrl })),
    });
    if (fullName) emitCentered(fullName, m.nameSz, 'bold', 'primary', 'name', 1.18);
    if (headline) {
      emitCentered(
        headline,
        m.headSz,
        doc.template === 'classic' ? 'italic' : 'regular',
        'secondary',
        'headline',
        1.3,
      );
    }

    if (contacts.length > 0) {
      const sep = '  |  ';
      const sepW = measure(sep, m.contactSz, 'regular');
      const rows: ContactSeg[][] = [];
      let row: ContactSeg[] = [];
      let rowW = 0;
      for (const seg of contacts) {
        const w = measure(seg.text, m.contactSz, 'regular');
        const add = row.length ? sepW + w : w;
        if (row.length && rowW + add > contentW) {
          rows.push(row);
          row = [seg];
          rowW = w;
        } else {
          row.push(seg);
          rowW += add;
        }
      }
      if (row.length) rows.push(row);

      cursorY -= 2;
      for (const r of rows) {
        const totalW = r.reduce(
          (a, s, i) => a + measure(s.text, m.contactSz, 'regular') + (i ? sepW : 0),
          0,
        );
        let x = m.centered ? m.mx + Math.max(0, (contentW - totalW) / 2) : m.mx;
        const y = cursorY - m.contactSz;
        r.forEach((seg, i) => {
          if (i) {
            drawText(x, y, sep, 'contact', { size: m.contactSz, tone: 'muted' });
            x += sepW;
          }
          const w = measure(seg.text, m.contactSz, 'regular');
          drawText(x, y, seg.text, 'contact', {
            size: m.contactSz,
            tone: 'secondary',
            linkUrl: seg.linkUrl,
            linkWidth: seg.linkUrl ? w : undefined,
          });
          x += w;
        });
        cursorY -= m.contactSz * 1.42;
      }
    }
    if (doc.template === 'minimal') {
      cursorY -= 3;
      drawRule(cursorY, 0.75, 'subtle');
      cursorY -= 4;
    }
  }

  function emitHeading(key: ResumeSectionKey, minH: number): void {
    activeSec = key;
    const title = RESUME_SECTION_LABELS[key].toUpperCase();
    const gap = atTop() ? 0 : m.secGap;
    if (!atTop() && cursorY - (gap + headingTotalH + minH) < m.my) startPage();
    else cursorY -= gap;
    const y = cursorY - m.secSz;
    drawText(m.mx, y, title, 'section-heading', { size: m.secSz, v: 'bold' });
    pushPreview({ kind: 'section-heading', sectionKey: key, title });
    const ruleY = y - 3.5;
    drawRule(
      ruleY,
      doc.template === 'classic' ? 0.75 : 0.5,
      doc.template === 'classic' ? 'strong' : 'subtle',
    );
    cursorY = ruleY - m.ruleGap;
  }

  function emitTwoCol(
    leftText: string,
    rightText: string,
    primary: boolean,
    rV: ResumeFontVariant = 'regular',
    linkUrl?: string,
  ): void {
    const lSz = primary ? m.titleSz : m.bodySz;
    const lV: ResumeFontVariant = primary ? 'bold' : 'italic';
    const lTone: ResumeTextTone = primary ? 'primary' : 'secondary';
    const rTone: ResumeTextTone = primary ? 'secondary' : 'muted';
    const rightW = rightText ? measure(rightText, m.bodySz, rV) : 0;
    const lines = wrapTextLines(
      leftText,
      Math.max(120, contentW - rightW - (rightText ? 12 : 0)),
      lSz,
      lV,
      measure,
    );
    const step = lSz * m.lh;
    const rX = m.mx + Math.max(0, contentW - rightW);

    if (!lines.length && rightText) {
      drawText(rX, cursorY - m.bodySz, rightText, 'entry-meta', { v: rV, tone: rTone });
      cursorY -= step;
      return;
    }
    lines.forEach((line, i) => {
      const y = cursorY - lSz;
      drawText(m.mx, y, line, primary ? 'entry-title' : 'entry-subtitle', {
        size: lSz,
        v: lV,
        tone: lTone,
        linkUrl: i === 0 ? linkUrl : undefined,
        linkWidth: i === 0 && linkUrl ? measure(line, lSz, lV) : undefined,
      });
      if (i === 0 && rightText) drawText(rX, y, rightText, 'entry-meta', { v: rV, tone: rTone });
      cursorY -= step;
    });
  }

  function emitBullets(bullets: readonly string[]): void {
    const maxW = Math.max(80, contentW - m.bulletIndent);
    for (const raw of bullets) {
      const text = clean(raw)
        .replace(/^\s*\u2022+\s*/, '')
        .trim();
      if (!text) continue;
      const lines = wrapTextLines(text, maxW, m.bodySz, 'regular', measure);
      if (!lines.length) continue;
      ensureSpace(bodyH);
      pushPreview({ kind: 'bullet', text });
      lines.forEach((line, i) => {
        if (i) ensureSpace(bodyH);
        const y = cursorY - m.bodySz;
        if (!i) drawText(m.mx + 2, y, '•', 'bullet', { tone: 'secondary' });
        drawText(m.mx + m.bulletIndent, y, line, 'bullet');
        cursorY -= bodyH;
      });
      cursorY -= m.bulletGap;
    }
  }

  function emitEntries(key: ResumeSectionKey, entries: readonly EntryItem[], gapScale = 1): void {
    const first = entries[0];
    if (!first) return;
    const est = (e: EntryItem) =>
      titleH + (e.hasSubEst ? bodyH : 0) + (e.bullets?.some((b) => b.trim()) ? bodyH : 0);
    emitHeading(key, est(first));
    const gap = m.entryGap * gapScale;
    entries.forEach((e, idx) => {
      if (idx) {
        ensureSpace(gap + est(e));
        if (!atTop()) cursorY -= gap;
      }
      pushPreview({
        kind: 'entry-header',
        primary: e.primary,
        secondary: '',
        metaRight: e.metaRight,
        subtitleLeft: e.subLeft,
        subtitleRight: e.subRight,
        href: e.href,
      });
      emitTwoCol(e.primary, e.metaRight, true, 'regular', e.href);
      if (e.subLeft || e.subRight) emitTwoCol(e.subLeft, e.subRight, false, e.subRightV);
      if (e.bullets) emitBullets(e.bullets);
    });
  }

  const pair = (aRaw: string, bRaw: string) => {
    const a = clean(aRaw).trim();
    const b = clean(bRaw).trim();
    return { primary: a || b, subLeft: a && b ? b : '' };
  };

  for (const key of doc.sectionOrder) {
    if (!doc.sectionVisibility[key]) continue;
    if (key === 'summary') {
      const text = clean(doc.summary).trim();
      if (!text) continue;
      const lines = wrapTextLines(text, contentW, m.bodySz, 'regular', measure);
      emitHeading('summary', Math.min(2, lines.length) * bodyH);
      pushPreview({ kind: 'paragraph', text });
      for (const line of lines) {
        ensureSpace(bodyH);
        drawText(m.mx, cursorY - m.bodySz, line, 'body');
        cursorY -= bodyH;
      }
    } else if (key === 'experience') {
      emitEntries(
        'experience',
        doc.experience
          .filter((e) => e.role.trim() || e.company.trim() || e.bullets.some((b) => b.trim()))
          .map((e) => ({
            ...pair(e.role, e.company),
            metaRight: clean(e.dateRange).trim(),
            subRight: clean(e.location).trim(),
            subRightV: 'italic',
            bullets: e.bullets,
            hasSubEst: Boolean(e.company.trim() || e.location.trim()),
          })),
      );
    } else if (key === 'education') {
      emitEntries(
        'education',
        doc.education
          .filter((e) => e.institution.trim() || e.degree.trim())
          .map((e) => ({
            ...pair(e.institution, e.degree),
            metaRight: clean(e.dates).trim(),
            subRight: clean(e.honors).trim(),
            hasSubEst: Boolean(e.degree.trim() || e.honors.trim()),
          })),
      );
    } else if (key === 'skills') {
      const groups = doc.skills
        .map((g) => ({
          category: clean(g.category).trim(),
          itemsText: g.items
            .map((s) => clean(s).trim())
            .filter(Boolean)
            .join(', '),
        }))
        .filter((g) => g.category || g.itemsText);
      const first = groups[0];
      if (!first) continue;
      const firstStr = first.category ? `${first.category}: ${first.itemsText}` : first.itemsText;
      emitHeading(
        'skills',
        Math.max(1, wrapTextLines(firstStr, contentW, m.bodySz, 'regular', measure).length) *
          bodyH +
          m.bulletGap,
      );
      for (const { category, itemsText } of groups) {
        const prefix = category ? `${category}: ` : '';
        const lines = wrapTextLines(
          `${prefix}${itemsText}`,
          contentW,
          m.bodySz,
          'regular',
          measure,
        );
        ensureSpace(Math.max(1, lines.length) * bodyH);
        pushPreview({ kind: 'skill-row', category, itemsText });
        lines.forEach((line, i) => {
          const y = cursorY - m.bodySz;
          if (!i && prefix && line.startsWith(prefix)) {
            drawText(m.mx, y, prefix, 'body', { v: 'bold' });
            const rest = line.slice(prefix.length);
            if (rest) drawText(m.mx + measure(prefix, m.bodySz, 'bold'), y, rest, 'body');
          } else {
            drawText(m.mx, y, line, 'body');
          }
          cursorY -= bodyH;
        });
        cursorY -= m.bulletGap;
      }
    } else if (key === 'projects') {
      emitEntries(
        'projects',
        doc.projects
          .filter((p) => p.name.trim() || p.roleOrTech.trim() || p.bullets.some((b) => b.trim()))
          .map((p) => ({
            ...pair(p.name, p.roleOrTech),
            metaRight: clean(p.dates).trim(),
            subRight: stripUrl(clean(p.url)),
            href: normalizeSafeExternalUrl(p.url) ?? undefined,
            bullets: p.bullets,
            hasSubEst: Boolean(p.roleOrTech.trim()),
          })),
      );
    } else {
      emitEntries(
        'certifications',
        doc.certifications
          .filter((c) => c.name.trim() || c.issuer.trim())
          .map((c) => ({
            ...pair(c.name, c.issuer),
            metaRight: clean(c.date).trim(),
            subRight: '',
            href: normalizeSafeExternalUrl(c.url) ?? undefined,
            hasSubEst: Boolean(c.issuer.trim()),
          })),
        0.7,
      );
    }
  }

  return {
    pageWidthPt: dims.width,
    pageHeightPt: dims.height,
    fontFamily: m.fontFamily,
    template: doc.template,
    pageSize: doc.pageSize,
    density: doc.density,
    pages,
  };
}
