import {
  RESUME_SECTION_LABELS,
  normalizeSafeExternalUrl,
  preNormalizePastedBullets,
  type ResumeCertificationItem,
  type ResumeDensity,
  type ResumeDocument,
  type ResumeEducationItem,
  type ResumeExperienceItem,
  type ResumePageSize,
  type ResumeProjectItem,
  type ResumeSectionKey,
  type ResumeSkillGroup,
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

export type TextWidthMeasurer = (
  text: string,
  fontSize: number,
  variant: ResumeFontVariant,
) => number;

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
  | {
      readonly kind: 'paragraph';
      readonly text: string;
    }
  | {
      readonly kind: 'entry-header';
      readonly primary: string;
      readonly secondary: string;
      readonly metaRight: string;
      readonly subtitleLeft: string;
      readonly subtitleRight: string;
      readonly href?: string;
    }
  | {
      readonly kind: 'bullet';
      readonly text: string;
    }
  | {
      readonly kind: 'skill-row';
      readonly category: string;
      readonly itemsText: string;
    };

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

interface TemplateStyleMetrics {
  readonly fontFamily: ResumeFontFamily;
  readonly centeredHeader: boolean;
  readonly uppercaseHeadings: boolean;
  readonly marginX: number;
  readonly marginY: number;
  readonly nameSize: number;
  readonly headlineSize: number;
  readonly contactSize: number;
  readonly sectionHeadingSize: number;
  readonly entryTitleSize: number;
  readonly bodySize: number;
  readonly lineHeightFactor: number;
  readonly sectionGapBefore: number;
  readonly sectionGapAfterRule: number;
  readonly entryGap: number;
  readonly bulletGap: number;
  readonly bulletIndent: number;
}

const DENSITY_SCALE: Readonly<Record<ResumeDensity, number>> = {
  compact: 0.86,
  standard: 1,
  relaxed: 1.18,
};

function getTemplateMetrics(
  template: ResumeTemplateId,
  density: ResumeDensity,
): TemplateStyleMetrics {
  const s = DENSITY_SCALE[density];
  if (template === 'classic') {
    return {
      fontFamily: 'serif',
      centeredHeader: true,
      uppercaseHeadings: true,
      marginX: Math.round(52 * (density === 'compact' ? 0.88 : 1)),
      marginY: Math.round(46 * (density === 'compact' ? 0.85 : density === 'relaxed' ? 1.08 : 1)),
      nameSize: 19,
      headlineSize: 10.5,
      contactSize: 9.2,
      sectionHeadingSize: 10.5,
      entryTitleSize: 10.2,
      bodySize: 9.8,
      lineHeightFactor: 1.32 * (density === 'compact' ? 0.94 : density === 'relaxed' ? 1.08 : 1),
      sectionGapBefore: 13 * s,
      sectionGapAfterRule: 6 * s,
      entryGap: 7.5 * s,
      bulletGap: 2.5 * s,
      bulletIndent: 12,
    };
  }
  if (template === 'minimal') {
    return {
      fontFamily: 'sans',
      centeredHeader: false,
      uppercaseHeadings: true,
      marginX: Math.round(50 * (density === 'compact' ? 0.88 : 1)),
      marginY: Math.round(46 * (density === 'compact' ? 0.85 : density === 'relaxed' ? 1.08 : 1)),
      nameSize: 19.5,
      headlineSize: 10.5,
      contactSize: 8.8,
      sectionHeadingSize: 9.2,
      entryTitleSize: 10,
      bodySize: 9.5,
      lineHeightFactor: 1.34 * (density === 'compact' ? 0.94 : density === 'relaxed' ? 1.08 : 1),
      sectionGapBefore: 14 * s,
      sectionGapAfterRule: 6.5 * s,
      entryGap: 8 * s,
      bulletGap: 2.8 * s,
      bulletIndent: 12,
    };
  }
  return {
    fontFamily: 'sans',
    centeredHeader: false,
    uppercaseHeadings: true,
    marginX: Math.round(38 * (density === 'relaxed' ? 1.12 : 1)),
    marginY: Math.round(34 * (density === 'relaxed' ? 1.15 : 1)),
    nameSize: 16.5,
    headlineSize: 9.5,
    contactSize: 8.4,
    sectionHeadingSize: 8.8,
    entryTitleSize: 9.4,
    bodySize: 8.9,
    lineHeightFactor: 1.24 * (density === 'compact' ? 0.94 : density === 'relaxed' ? 1.08 : 1),
    sectionGapBefore: 9.5 * s,
    sectionGapAfterRule: 4.5 * s,
    entryGap: 5.2 * s,
    bulletGap: 1.8 * s,
    bulletIndent: 10,
  };
}

/**
 * Lightweight Standard-14 average character width estimator used in live preview so pagination
 * closely matches `@cantoo/pdf-lib` without eagerly importing `@suite/engine-pdf`.
 */
export function estimateStandardTextWidth(
  text: string,
  fontSize: number,
  variant: ResumeFontVariant,
): number {
  let units = 0;
  for (const ch of text) {
    if (ch === ' ') {
      units += 0.28;
    } else if ("ilI1.,:;'|!()[]".includes(ch)) {
      units += 0.28;
    } else if ('fjtfr'.includes(ch)) {
      units += 0.34;
    } else if ('mwMW@%&'.includes(ch)) {
      units += 0.78;
    } else if (ch >= 'A' && ch <= 'Z') {
      units += 0.64;
    } else {
      units += 0.51;
    }
  }
  const variantScale = variant === 'bold' ? 1.06 : 1;
  return units * fontSize * variantScale;
}

function breakLongWord(
  word: string,
  maxWidth: number,
  fontSize: number,
  variant: ResumeFontVariant,
  measure: TextWidthMeasurer,
): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of word) {
    const next = current + ch;
    if (current.length > 0 && measure(next, fontSize, variant) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) {
    parts.push(current);
  }
  return parts;
}

/**
 * Deterministically wraps a single paragraph (or multi-line string) into lines that fit within
 * `maxWidth` points under `measure`.
 */
export function wrapTextLines(
  rawText: string,
  maxWidth: number,
  fontSize: number,
  variant: ResumeFontVariant,
  measure: TextWidthMeasurer,
): string[] {
  const safeMaxWidth = Math.max(40, maxWidth);
  const paragraphs = rawText.replace(/\r\n?/g, '\n').split('\n');
  const allLines: string[] = [];

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (measure(candidate, fontSize, variant) <= safeMaxWidth) {
        currentLine = candidate;
        continue;
      }

      if (currentLine) {
        allLines.push(currentLine);
        currentLine = '';
      }

      if (measure(word, fontSize, variant) <= safeMaxWidth) {
        currentLine = word;
      } else {
        const chunks = breakLongWord(word, safeMaxWidth, fontSize, variant, measure);
        for (let i = 0; i < chunks.length - 1; i++) {
          const chunk = chunks[i];
          if (chunk) allLines.push(chunk);
        }
        currentLine = chunks[chunks.length - 1] ?? '';
      }
    }

    if (currentLine) {
      allLines.push(currentLine);
    }
  }

  return allLines;
}

interface MutablePage {
  readonly pageNumber: number;
  readonly ops: PlannedDrawOp[];
  readonly previewBlocks: PreviewBlock[];
}

class PageCursor {
  readonly pages: MutablePage[] = [];
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly marginX: number;
  readonly marginY: number;
  readonly contentWidth: number;
  cursorY: number;

  constructor(pageWidth: number, pageHeight: number, marginX: number, marginY: number) {
    this.pageWidth = pageWidth;
    this.pageHeight = pageHeight;
    this.marginX = marginX;
    this.marginY = marginY;
    this.contentWidth = pageWidth - marginX * 2;
    this.cursorY = pageHeight - marginY;
    this.startPage();
  }

  get currentPage(): MutablePage {
    const page = this.pages[this.pages.length - 1];
    if (!page) {
      throw new Error('Layout cursor has no active page.');
    }
    return page;
  }

  get isAtTopOfPage(): boolean {
    return this.currentPage.ops.length === 0;
  }

  startPage(): void {
    this.pages.push({
      pageNumber: this.pages.length + 1,
      ops: [],
      previewBlocks: [],
    });
    this.cursorY = this.pageHeight - this.marginY;
  }

  ensureSpace(requiredHeight: number): void {
    if (!this.isAtTopOfPage && this.cursorY - requiredHeight < this.marginY) {
      this.startPage();
    }
  }

  advance(delta: number): void {
    this.cursorY -= delta;
  }

  pushOp(op: PlannedDrawOp): void {
    this.currentPage.ops.push(op);
  }

  pushPreview(block: PreviewBlock): void {
    this.currentPage.previewBlocks.push(block);
  }
}

interface ContactSegment {
  readonly text: string;
  readonly linkUrl?: string;
}

function buildContactSegments(
  doc: ResumeDocument,
  clean: (text: string) => string,
): ContactSegment[] {
  const segments: ContactSegment[] = [];
  const b = doc.basics;
  const location = clean(b.location).trim();
  const email = clean(b.email).trim();
  const phone = clean(b.phone).trim();
  const website = clean(b.website).trim();

  if (location) segments.push({ text: location });
  if (email) {
    const emailHref = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : undefined;
    segments.push({ text: email, linkUrl: emailHref });
  }
  if (phone) segments.push({ text: phone });
  if (website) {
    const href = normalizeSafeExternalUrl(b.website) ?? undefined;
    const display = website.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    segments.push({ text: display, linkUrl: href });
  }
  for (const link of b.links) {
    const rawUrl = link.url.trim();
    const rawLabel = clean(link.label).trim();
    const href = normalizeSafeExternalUrl(rawUrl) ?? undefined;
    const fallbackText = clean(rawUrl)
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '');
    const display = rawLabel || fallbackText;
    if (display) {
      segments.push({ text: display, linkUrl: href });
    }
  }
  return segments;
}

function hasSectionContent(doc: ResumeDocument, key: ResumeSectionKey): boolean {
  if (!doc.sectionVisibility[key]) return false;
  let hasContent = false;
  switch (key) {
    case 'summary':
      hasContent = doc.summary.trim().length > 0;
      break;
    case 'experience':
      hasContent = doc.experience.some(
        (e) => e.role.trim() || e.company.trim() || e.bullets.some((b) => b.trim().length > 0),
      );
      break;
    case 'education':
      hasContent = doc.education.some((e) => e.institution.trim() || e.degree.trim());
      break;
    case 'skills':
      hasContent = doc.skills.some(
        (s) => s.category.trim() || s.items.some((item) => item.trim().length > 0),
      );
      break;
    case 'projects':
      hasContent = doc.projects.some(
        (p) => p.name.trim() || p.roleOrTech.trim() || p.bullets.some((b) => b.trim().length > 0),
      );
      break;
    case 'certifications':
      hasContent = doc.certifications.some((c) => c.name.trim() || c.issuer.trim());
      break;
  }
  return hasContent;
}

/**
 * Plans deterministic single-column ATS-safe layout and multi-page pagination with orphan-heading
 * prevention. Shared by both live preview and `@cantoo/pdf-lib` PDF generation.
 */
export function planResumeLayout(
  doc: ResumeDocument,
  options: PlanResumeLayoutOptions = {},
): ResumeLayoutPlan {
  const measure = options.measureTextWidth ?? estimateStandardTextWidth;
  const normalize = options.normalizeText ?? ((text: string) => preNormalizePastedBullets(text));
  const clean = (text: string): string => normalize(preNormalizePastedBullets(text));

  const dims = PAGE_DIMENSIONS_PT[doc.pageSize];
  const m = getTemplateMetrics(doc.template, doc.density);
  const bodyLineH = m.bodySize * m.lineHeightFactor;
  const entryTitleLineH = m.entryTitleSize * m.lineHeightFactor;
  const sectionHeadingTotalH = m.sectionHeadingSize + 4 + m.sectionGapAfterRule;

  const cursor = new PageCursor(dims.width, dims.height, m.marginX, m.marginY);

  // 1. Header
  const fullName = clean(doc.basics.fullName).trim();
  const headline = clean(doc.basics.headline).trim();
  const contactSegments = buildContactSegments(doc, clean);

  if (fullName || headline || contactSegments.length > 0) {
    cursor.pushPreview({
      kind: 'header',
      fullName,
      headline,
      contactTokens: contactSegments.map((seg) => ({ text: seg.text, href: seg.linkUrl })),
    });

    if (fullName) {
      const nameLines = wrapTextLines(fullName, cursor.contentWidth, m.nameSize, 'bold', measure);
      for (const line of nameLines) {
        const baselineY = cursor.cursorY - m.nameSize;
        const lineW = measure(line, m.nameSize, 'bold');
        const x = m.centeredHeader
          ? cursor.marginX + Math.max(0, (cursor.contentWidth - lineW) / 2)
          : cursor.marginX;
        cursor.pushOp({
          type: 'text',
          x,
          y: baselineY,
          text: line,
          fontSize: m.nameSize,
          variant: 'bold',
          tone: 'primary',
          role: 'name',
        });
        cursor.advance(m.nameSize * 1.18);
      }
    }

    if (headline) {
      const headlineLines = wrapTextLines(
        headline,
        cursor.contentWidth,
        m.headlineSize,
        doc.template === 'classic' ? 'italic' : 'regular',
        measure,
      );
      const variant: ResumeFontVariant = doc.template === 'classic' ? 'italic' : 'regular';
      for (const line of headlineLines) {
        const baselineY = cursor.cursorY - m.headlineSize;
        const lineW = measure(line, m.headlineSize, variant);
        const x = m.centeredHeader
          ? cursor.marginX + Math.max(0, (cursor.contentWidth - lineW) / 2)
          : cursor.marginX;
        cursor.pushOp({
          type: 'text',
          x,
          y: baselineY,
          text: line,
          fontSize: m.headlineSize,
          variant,
          tone: 'secondary',
          role: 'headline',
        });
        cursor.advance(m.headlineSize * 1.3);
      }
    }

    if (contactSegments.length > 0) {
      const sep = '  |  ';
      const sepW = measure(sep, m.contactSize, 'regular');
      // Group segments into visual rows fitting contentWidth
      const rows: ContactSegment[][] = [];
      let currentRow: ContactSegment[] = [];
      let currentRowW = 0;

      for (const seg of contactSegments) {
        const segW = measure(seg.text, m.contactSize, 'regular');
        const addedW = currentRow.length === 0 ? segW : sepW + segW;
        if (currentRow.length > 0 && currentRowW + addedW > cursor.contentWidth) {
          rows.push(currentRow);
          currentRow = [seg];
          currentRowW = segW;
        } else {
          currentRow.push(seg);
          currentRowW += addedW;
        }
      }
      if (currentRow.length > 0) rows.push(currentRow);

      cursor.advance(2);
      for (const row of rows) {
        const rowW = row.reduce(
          (acc, seg, idx) =>
            acc + measure(seg.text, m.contactSize, 'regular') + (idx > 0 ? sepW : 0),
          0,
        );
        let drawX = m.centeredHeader
          ? cursor.marginX + Math.max(0, (cursor.contentWidth - rowW) / 2)
          : cursor.marginX;
        const baselineY = cursor.cursorY - m.contactSize;

        for (let i = 0; i < row.length; i++) {
          const seg = row[i];
          if (!seg) continue;
          if (i > 0) {
            cursor.pushOp({
              type: 'text',
              x: drawX,
              y: baselineY,
              text: sep,
              fontSize: m.contactSize,
              variant: 'regular',
              tone: 'muted',
              role: 'contact',
            });
            drawX += sepW;
          }
          const segW = measure(seg.text, m.contactSize, 'regular');
          cursor.pushOp({
            type: 'text',
            x: drawX,
            y: baselineY,
            text: seg.text,
            fontSize: m.contactSize,
            variant: 'regular',
            tone: 'secondary',
            role: 'contact',
            linkUrl: seg.linkUrl,
            linkWidth: seg.linkUrl ? segW : undefined,
          });
          drawX += segW;
        }
        cursor.advance(m.contactSize * 1.42);
      }
    }

    if (doc.template === 'minimal') {
      cursor.advance(3);
      cursor.pushOp({
        type: 'rule',
        x1: cursor.marginX,
        x2: cursor.marginX + cursor.contentWidth,
        y: cursor.cursorY,
        thickness: 0.75,
        tone: 'subtle',
      });
      cursor.advance(4);
    }
  }

  function emitSectionHeading(sectionKey: ResumeSectionKey, minFirstContentHeight: number): void {
    const label = RESUME_SECTION_LABELS[sectionKey];
    const headingText = m.uppercaseHeadings ? label.toUpperCase() : label;
    const gapBefore = cursor.isAtTopOfPage ? 0 : m.sectionGapBefore;
    const required = gapBefore + sectionHeadingTotalH + minFirstContentHeight;

    if (!cursor.isAtTopOfPage && cursor.cursorY - required < cursor.marginY) {
      cursor.startPage();
    } else if (gapBefore > 0) {
      cursor.advance(gapBefore);
    }

    const baselineY = cursor.cursorY - m.sectionHeadingSize;
    cursor.pushOp({
      type: 'text',
      x: cursor.marginX,
      y: baselineY,
      text: headingText,
      fontSize: m.sectionHeadingSize,
      variant: 'bold',
      tone: 'primary',
      role: 'section-heading',
      sectionKey,
    });
    cursor.pushPreview({
      kind: 'section-heading',
      sectionKey,
      title: headingText,
    });

    const ruleY = baselineY - 3.5;
    cursor.pushOp({
      type: 'rule',
      x1: cursor.marginX,
      x2: cursor.marginX + cursor.contentWidth,
      y: ruleY,
      thickness: doc.template === 'classic' ? 0.75 : 0.5,
      tone: doc.template === 'classic' ? 'strong' : 'subtle',
    });
    cursor.cursorY = ruleY - m.sectionGapAfterRule;
  }

  function emitTwoColHeaderRow(optionsRow: {
    readonly leftText: string;
    readonly leftVariant: ResumeFontVariant;
    readonly leftSize: number;
    readonly leftTone: ResumeTextTone;
    readonly rightText: string;
    readonly rightVariant: ResumeFontVariant;
    readonly rightSize: number;
    readonly rightTone: ResumeTextTone;
    readonly roleLeft: ResumeTextRole;
    readonly roleRight: ResumeTextRole;
    readonly linkUrl?: string;
    readonly sectionKey: ResumeSectionKey;
  }): void {
    const rightW = optionsRow.rightText
      ? measure(optionsRow.rightText, optionsRow.rightSize, optionsRow.rightVariant)
      : 0;
    const minGap = optionsRow.rightText ? 12 : 0;
    const maxLeftW = Math.max(120, cursor.contentWidth - rightW - minGap);
    const leftLines = wrapTextLines(
      optionsRow.leftText,
      maxLeftW,
      optionsRow.leftSize,
      optionsRow.leftVariant,
      measure,
    );
    const rowLineH = optionsRow.leftSize * m.lineHeightFactor;

    if (leftLines.length === 0 && optionsRow.rightText) {
      const baselineY = cursor.cursorY - optionsRow.rightSize;
      cursor.pushOp({
        type: 'text',
        x: cursor.marginX + Math.max(0, cursor.contentWidth - rightW),
        y: baselineY,
        text: optionsRow.rightText,
        fontSize: optionsRow.rightSize,
        variant: optionsRow.rightVariant,
        tone: optionsRow.rightTone,
        role: optionsRow.roleRight,
        sectionKey: optionsRow.sectionKey,
      });
      cursor.advance(rowLineH);
      return;
    }

    for (let i = 0; i < leftLines.length; i++) {
      const line = leftLines[i];
      if (!line) continue;
      const baselineY = cursor.cursorY - optionsRow.leftSize;
      const lineW = measure(line, optionsRow.leftSize, optionsRow.leftVariant);
      cursor.pushOp({
        type: 'text',
        x: cursor.marginX,
        y: baselineY,
        text: line,
        fontSize: optionsRow.leftSize,
        variant: optionsRow.leftVariant,
        tone: optionsRow.leftTone,
        role: optionsRow.roleLeft,
        sectionKey: optionsRow.sectionKey,
        linkUrl: i === 0 ? optionsRow.linkUrl : undefined,
        linkWidth: i === 0 && optionsRow.linkUrl ? lineW : undefined,
      });
      if (i === 0 && optionsRow.rightText) {
        cursor.pushOp({
          type: 'text',
          x: cursor.marginX + Math.max(0, cursor.contentWidth - rightW),
          y: baselineY,
          text: optionsRow.rightText,
          fontSize: optionsRow.rightSize,
          variant: optionsRow.rightVariant,
          tone: optionsRow.rightTone,
          role: optionsRow.roleRight,
          sectionKey: optionsRow.sectionKey,
        });
      }
      cursor.advance(rowLineH);
    }
  }

  function emitBullets(bullets: readonly string[], sectionKey: ResumeSectionKey): void {
    const bulletChar = '•';
    const textX = cursor.marginX + m.bulletIndent;
    const textMaxW = Math.max(80, cursor.contentWidth - m.bulletIndent);

    for (const rawBullet of bullets) {
      const bulletText = clean(rawBullet)
        .replace(/^\s*\u2022+\s*/, '')
        .trim();
      if (!bulletText) continue;
      const lines = wrapTextLines(bulletText, textMaxW, m.bodySize, 'regular', measure);
      if (lines.length === 0) continue;

      // Keep at least first line of a bullet together without awkward lone start
      cursor.ensureSpace(bodyLineH);
      cursor.pushPreview({ kind: 'bullet', text: bulletText });

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        if (i > 0) {
          cursor.ensureSpace(bodyLineH);
        }
        const baselineY = cursor.cursorY - m.bodySize;
        if (i === 0) {
          cursor.pushOp({
            type: 'text',
            x: cursor.marginX + 2,
            y: baselineY,
            text: bulletChar,
            fontSize: m.bodySize,
            variant: 'regular',
            tone: 'secondary',
            role: 'bullet',
            sectionKey,
          });
        }
        cursor.pushOp({
          type: 'text',
          x: textX,
          y: baselineY,
          text: line,
          fontSize: m.bodySize,
          variant: 'regular',
          tone: 'primary',
          role: 'bullet',
          sectionKey,
        });
        cursor.advance(bodyLineH);
      }
      cursor.advance(m.bulletGap);
    }
  }

  function estimateExperienceFirstBlockHeight(item: ResumeExperienceItem): number {
    const hasSub = Boolean(item.company.trim() || item.location.trim());
    const hasBullet = item.bullets.some((b) => b.trim().length > 0);
    return entryTitleLineH + (hasSub ? bodyLineH : 0) + (hasBullet ? bodyLineH : 0);
  }

  function estimateEducationFirstBlockHeight(item: ResumeEducationItem): number {
    const hasSub = Boolean(item.degree.trim() || item.honors.trim());
    return entryTitleLineH + (hasSub ? bodyLineH : 0);
  }

  function estimateProjectFirstBlockHeight(item: ResumeProjectItem): number {
    const hasSub = Boolean(item.roleOrTech.trim());
    const hasBullet = item.bullets.some((b) => b.trim().length > 0);
    return entryTitleLineH + (hasSub ? bodyLineH : 0) + (hasBullet ? bodyLineH : 0);
  }

  function estimateSkillRowHeight(group: ResumeSkillGroup): number {
    const label = clean(group.category).trim();
    const itemsText = group.items
      .map((s) => clean(s).trim())
      .filter(Boolean)
      .join(', ');
    const combined = label ? `${label}: ${itemsText}` : itemsText;
    const lines = wrapTextLines(combined, cursor.contentWidth, m.bodySize, 'regular', measure);
    return Math.max(1, lines.length) * bodyLineH + m.bulletGap;
  }

  function estimateCertHeight(item: ResumeCertificationItem): number {
    const hasSub = Boolean(item.issuer.trim());
    return entryTitleLineH + (hasSub ? bodyLineH : 0);
  }

  // 2. Render each visible section in user-selected order
  for (const sectionKey of doc.sectionOrder) {
    if (!hasSectionContent(doc, sectionKey)) continue;

    switch (sectionKey) {
      case 'summary': {
        const text = clean(doc.summary).trim();
        const lines = wrapTextLines(text, cursor.contentWidth, m.bodySize, 'regular', measure);
        const minLines = Math.min(2, lines.length);
        emitSectionHeading('summary', minLines * bodyLineH);
        cursor.pushPreview({ kind: 'paragraph', text });

        for (const line of lines) {
          cursor.ensureSpace(bodyLineH);
          cursor.pushOp({
            type: 'text',
            x: cursor.marginX,
            y: cursor.cursorY - m.bodySize,
            text: line,
            fontSize: m.bodySize,
            variant: 'regular',
            tone: 'primary',
            role: 'body',
            sectionKey: 'summary',
          });
          cursor.advance(bodyLineH);
        }
        break;
      }

      case 'experience': {
        const entries = doc.experience.filter(
          (e) => e.role.trim() || e.company.trim() || e.bullets.some((b) => b.trim().length > 0),
        );
        const first = entries[0];
        if (!first) break;
        emitSectionHeading('experience', estimateExperienceFirstBlockHeight(first));

        for (let idx = 0; idx < entries.length; idx++) {
          const item = entries[idx];
          if (!item) continue;
          if (idx > 0) {
            cursor.ensureSpace(m.entryGap + estimateExperienceFirstBlockHeight(item));
            if (!cursor.isAtTopOfPage) cursor.advance(m.entryGap);
          }

          const role = clean(item.role).trim();
          const company = clean(item.company).trim();
          const location = clean(item.location).trim();
          const dateRange = clean(item.dateRange).trim();
          const primaryTitle = role || company;
          const subtitleLeft = role && company ? company : '';

          cursor.pushPreview({
            kind: 'entry-header',
            primary: primaryTitle,
            secondary: '',
            metaRight: dateRange,
            subtitleLeft,
            subtitleRight: location,
          });

          emitTwoColHeaderRow({
            leftText: primaryTitle,
            leftVariant: 'bold',
            leftSize: m.entryTitleSize,
            leftTone: 'primary',
            rightText: dateRange,
            rightVariant: 'regular',
            rightSize: m.bodySize,
            rightTone: 'secondary',
            roleLeft: 'entry-title',
            roleRight: 'entry-meta',
            sectionKey: 'experience',
          });

          if (subtitleLeft || location) {
            emitTwoColHeaderRow({
              leftText: subtitleLeft,
              leftVariant: 'italic',
              leftSize: m.bodySize,
              leftTone: 'secondary',
              rightText: location,
              rightVariant: 'italic',
              rightSize: m.bodySize,
              rightTone: 'muted',
              roleLeft: 'entry-subtitle',
              roleRight: 'entry-meta',
              sectionKey: 'experience',
            });
          }

          emitBullets(item.bullets, 'experience');
        }
        break;
      }

      case 'education': {
        const entries = doc.education.filter((e) => e.institution.trim() || e.degree.trim());
        const first = entries[0];
        if (!first) break;
        emitSectionHeading('education', estimateEducationFirstBlockHeight(first));

        for (let idx = 0; idx < entries.length; idx++) {
          const item = entries[idx];
          if (!item) continue;
          if (idx > 0) {
            cursor.ensureSpace(m.entryGap + estimateEducationFirstBlockHeight(item));
            if (!cursor.isAtTopOfPage) cursor.advance(m.entryGap);
          }

          const institution = clean(item.institution).trim();
          const degree = clean(item.degree).trim();
          const dates = clean(item.dates).trim();
          const honors = clean(item.honors).trim();

          cursor.pushPreview({
            kind: 'entry-header',
            primary: institution || degree,
            secondary: '',
            metaRight: dates,
            subtitleLeft: institution && degree ? degree : '',
            subtitleRight: honors,
          });

          emitTwoColHeaderRow({
            leftText: institution || degree,
            leftVariant: 'bold',
            leftSize: m.entryTitleSize,
            leftTone: 'primary',
            rightText: dates,
            rightVariant: 'regular',
            rightSize: m.bodySize,
            rightTone: 'secondary',
            roleLeft: 'entry-title',
            roleRight: 'entry-meta',
            sectionKey: 'education',
          });

          if ((institution && degree) || honors) {
            emitTwoColHeaderRow({
              leftText: institution && degree ? degree : '',
              leftVariant: 'italic',
              leftSize: m.bodySize,
              leftTone: 'secondary',
              rightText: honors,
              rightVariant: 'regular',
              rightSize: m.bodySize,
              rightTone: 'muted',
              roleLeft: 'entry-subtitle',
              roleRight: 'entry-meta',
              sectionKey: 'education',
            });
          }
        }
        break;
      }

      case 'skills': {
        const groups = doc.skills.filter(
          (g) => g.category.trim() || g.items.some((i) => i.trim().length > 0),
        );
        const first = groups[0];
        if (!first) break;
        emitSectionHeading('skills', estimateSkillRowHeight(first));

        for (const group of groups) {
          const category = clean(group.category).trim();
          const itemsText = group.items
            .map((s) => clean(s).trim())
            .filter(Boolean)
            .join(', ');
          if (!category && !itemsText) continue;

          const prefix = category ? `${category}: ` : '';
          const fullText = `${prefix}${itemsText}`;
          const lines = wrapTextLines(
            fullText,
            cursor.contentWidth,
            m.bodySize,
            'regular',
            measure,
          );
          cursor.ensureSpace(Math.max(1, lines.length) * bodyLineH);
          cursor.pushPreview({ kind: 'skill-row', category, itemsText });

          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!line) continue;
            const baselineY = cursor.cursorY - m.bodySize;
            if (i === 0 && prefix && line.startsWith(prefix)) {
              const prefixW = measure(prefix, m.bodySize, 'bold');
              cursor.pushOp({
                type: 'text',
                x: cursor.marginX,
                y: baselineY,
                text: prefix,
                fontSize: m.bodySize,
                variant: 'bold',
                tone: 'primary',
                role: 'body',
                sectionKey: 'skills',
              });
              const rest = line.slice(prefix.length);
              if (rest) {
                cursor.pushOp({
                  type: 'text',
                  x: cursor.marginX + prefixW,
                  y: baselineY,
                  text: rest,
                  fontSize: m.bodySize,
                  variant: 'regular',
                  tone: 'primary',
                  role: 'body',
                  sectionKey: 'skills',
                });
              }
            } else {
              cursor.pushOp({
                type: 'text',
                x: cursor.marginX,
                y: baselineY,
                text: line,
                fontSize: m.bodySize,
                variant: 'regular',
                tone: 'primary',
                role: 'body',
                sectionKey: 'skills',
              });
            }
            cursor.advance(bodyLineH);
          }
          cursor.advance(m.bulletGap);
        }
        break;
      }

      case 'projects': {
        const entries = doc.projects.filter(
          (p) => p.name.trim() || p.roleOrTech.trim() || p.bullets.some((b) => b.trim().length > 0),
        );
        const first = entries[0];
        if (!first) break;
        emitSectionHeading('projects', estimateProjectFirstBlockHeight(first));

        for (let idx = 0; idx < entries.length; idx++) {
          const item = entries[idx];
          if (!item) continue;
          if (idx > 0) {
            cursor.ensureSpace(m.entryGap + estimateProjectFirstBlockHeight(item));
            if (!cursor.isAtTopOfPage) cursor.advance(m.entryGap);
          }

          const name = clean(item.name).trim();
          const roleOrTech = clean(item.roleOrTech).trim();
          const dates = clean(item.dates).trim();
          const href = normalizeSafeExternalUrl(item.url) ?? undefined;
          const displayUrl = clean(item.url)
            .trim()
            .replace(/^https?:\/\//i, '')
            .replace(/\/+$/, '');

          cursor.pushPreview({
            kind: 'entry-header',
            primary: name || roleOrTech,
            secondary: '',
            metaRight: dates,
            subtitleLeft: name && roleOrTech ? roleOrTech : '',
            subtitleRight: displayUrl,
            href,
          });

          emitTwoColHeaderRow({
            leftText: name || roleOrTech,
            leftVariant: 'bold',
            leftSize: m.entryTitleSize,
            leftTone: 'primary',
            rightText: dates,
            rightVariant: 'regular',
            rightSize: m.bodySize,
            rightTone: 'secondary',
            roleLeft: 'entry-title',
            roleRight: 'entry-meta',
            linkUrl: href,
            sectionKey: 'projects',
          });

          if ((name && roleOrTech) || displayUrl) {
            emitTwoColHeaderRow({
              leftText: name && roleOrTech ? roleOrTech : '',
              leftVariant: 'italic',
              leftSize: m.bodySize,
              leftTone: 'secondary',
              rightText: displayUrl,
              rightVariant: 'regular',
              rightSize: m.bodySize,
              rightTone: 'muted',
              roleLeft: 'entry-subtitle',
              roleRight: 'entry-meta',
              sectionKey: 'projects',
            });
          }

          emitBullets(item.bullets, 'projects');
        }
        break;
      }

      case 'certifications': {
        const entries = doc.certifications.filter((c) => c.name.trim() || c.issuer.trim());
        const first = entries[0];
        if (!first) break;
        emitSectionHeading('certifications', estimateCertHeight(first));

        for (let idx = 0; idx < entries.length; idx++) {
          const item = entries[idx];
          if (!item) continue;
          if (idx > 0) {
            cursor.ensureSpace(m.entryGap * 0.7 + estimateCertHeight(item));
            if (!cursor.isAtTopOfPage) cursor.advance(m.entryGap * 0.7);
          }

          const name = clean(item.name).trim();
          const issuer = clean(item.issuer).trim();
          const date = clean(item.date).trim();
          const href = normalizeSafeExternalUrl(item.url) ?? undefined;

          cursor.pushPreview({
            kind: 'entry-header',
            primary: name || issuer,
            secondary: '',
            metaRight: date,
            subtitleLeft: name && issuer ? issuer : '',
            subtitleRight: '',
            href,
          });

          emitTwoColHeaderRow({
            leftText: name || issuer,
            leftVariant: 'bold',
            leftSize: m.entryTitleSize,
            leftTone: 'primary',
            rightText: date,
            rightVariant: 'regular',
            rightSize: m.bodySize,
            rightTone: 'secondary',
            roleLeft: 'entry-title',
            roleRight: 'entry-meta',
            linkUrl: href,
            sectionKey: 'certifications',
          });

          if (name && issuer) {
            emitTwoColHeaderRow({
              leftText: issuer,
              leftVariant: 'italic',
              leftSize: m.bodySize,
              leftTone: 'secondary',
              rightText: '',
              rightVariant: 'regular',
              rightSize: m.bodySize,
              rightTone: 'muted',
              roleLeft: 'entry-subtitle',
              roleRight: 'entry-meta',
              sectionKey: 'certifications',
            });
          }
        }
        break;
      }
    }
  }

  return {
    pageWidthPt: dims.width,
    pageHeightPt: dims.height,
    fontFamily: m.fontFamily,
    template: doc.template,
    pageSize: doc.pageSize,
    density: doc.density,
    pages: cursor.pages,
  };
}
