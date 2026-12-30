import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import { generateResumePdf } from './resume-pdf-engine.ts';
import { createBlankResume, createSampleResume, type ResumeDocument } from './resume-schema.ts';

interface ExtractedPdfPageInfo {
  readonly text: string;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly linkUrls: readonly string[];
}

async function inspectPdfWithPdfJs(bytes: Uint8Array): Promise<{
  readonly pages: readonly ExtractedPdfPageInfo[];
  readonly info: Record<string, unknown>;
  readonly hasXmpMetadata: boolean;
}> {
  const loadingTask = getDocument({ data: bytes.slice(), useSystemFonts: true });
  const pdf = await loadingTask.promise;
  try {
    const meta = await pdf.getMetadata();
    const pages: ExtractedPdfPageInfo[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const strings: string[] = [];
      for (const item of content.items) {
        if ('str' in item && typeof item.str === 'string') {
          strings.push(item.str);
        }
      }
      const annotations: unknown[] = await page.getAnnotations();
      const linkUrls: string[] = [];
      for (const annot of annotations) {
        if (typeof annot === 'object' && annot !== null && 'url' in annot) {
          const urlVal: unknown = Reflect.get(annot, 'url');
          if (typeof urlVal === 'string') {
            linkUrls.push(urlVal);
          }
        }
      }
      pages.push({
        text: strings.join(' '),
        widthPt: Math.round(viewport.width * 100) / 100,
        heightPt: Math.round(viewport.height * 100) / 100,
        linkUrls,
      });
      page.cleanup();
    }

    const rawInfo: Record<string, unknown> = {};
    for (const key of ['Title', 'Author', 'Subject', 'Keywords', 'Producer', 'Creator']) {
      rawInfo[key] = Reflect.get(meta.info, key);
    }
    const rawMetadata: unknown = meta.metadata;
    return {
      pages,
      info: rawInfo,
      hasXmpMetadata: rawMetadata !== null && rawMetadata !== undefined,
    };
  } finally {
    await loadingTask.destroy();
  }
}

describe('resume-pdf-engine ATS-clean selectable-text PDF generation', () => {
  it('preserves exact top-to-bottom selectable text reading order, strips Info/XMP metadata, and embeds clickable links', async () => {
    const sample = createSampleResume();
    const result = await generateResumePdf(sample);

    expect(result.bytes.subarray(0, 5)).toEqual(new TextEncoder().encode('%PDF-'));
    expect(result.pageCount).toBeGreaterThanOrEqual(1);

    const inspected = await inspectPdfWithPdfJs(result.bytes);
    expect(inspected.pages.length).toBe(result.pageCount);
    expect(inspected.pages[0]?.widthPt).toBeCloseTo(612, 0);
    expect(inspected.pages[0]?.heightPt).toBeCloseTo(792, 0);

    // (a) Verify deterministic top-to-bottom ATS reading order across all sections
    const fullText = inspected.pages.map((p) => p.text).join('\n');
    const orderedMarkers = [
      'Jordan Ellis',
      'Senior Software Engineer',
      'jordan.ellis@example.com',
      'SUMMARY',
      'EXPERIENCE',
      'Senior Frontend Engineer',
      'Cascadia Cloud Systems',
      'Software Engineer',
      'Harborview Analytics',
      'EDUCATION',
      'Oregon State University',
      'SKILLS',
      'Languages:',
      'PROJECTS',
      'Offline Budget Ledger',
      'CERTIFICATIONS',
      'Certified Web Accessibility Specialist',
    ];

    let lastIndex = -1;
    for (const marker of orderedMarkers) {
      const idx = fullText.indexOf(marker, lastIndex + 1);
      expect(idx, `Missing expected ATS text marker: "${marker}"`).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }

    // (b) Verify Info and XMP metadata are stripped (zero generator fingerprints)
    expect(inspected.hasXmpMetadata).toBe(false);
    expect(inspected.info.Title ?? '').toBe('');
    expect(inspected.info.Author ?? '').toBe('');
    expect(inspected.info.Subject ?? '').toBe('');
    expect(inspected.info.Keywords ?? '').toBe('');
    expect(inspected.info.Producer ?? '').toBe('');
    expect(inspected.info.Creator ?? '').toBe('');

    // Verify clickable mailto: and https:// link annotations exist
    const allLinks = inspected.pages.flatMap((p) => p.linkUrls);
    expect(allLinks).toContain('mailto:jordan.ellis@example.com');
    expect(allLinks).toContain('https://jordanellis.example.dev/');
    expect(allLinks).toContain('https://github.com/jordan-ellis');
    expect(allLinks).toContain('https://github.com/jordan-ellis/offline-ledger');
  });

  it('normalizes curly quotes, em-dashes, pasted bullets, extended Latin, and non-Latin glyphs cleanly without WinAnsi errors', async () => {
    const base = createBlankResume();
    const tricky: ResumeDocument = {
      ...base,
      basics: {
        ...base.basics,
        fullName: 'Renée Łukasz — “Lead”',
        headline: 'Architect • Systems’ Craft',
        email: 'renee@example.com',
      },
      summary:
        'Pasted from Word: “quoted” — ‘single’ – en-dash → arrow; ● ▪ ◦ bullets; Tokyo 東京 🚀.',
      experience: [
        {
          id: 'exp-1',
          role: 'Lead Engineer',
          company: 'Česká Tech',
          location: 'Prague',
          dateRange: '2021 – Present',
          bullets: ['● Cut latency by 40% — zero regressions.'],
        },
      ],
    };

    const result = await generateResumePdf(tricky);
    const inspected = await inspectPdfWithPdfJs(result.bytes);
    const text = inspected.pages.map((p) => p.text).join(' ');

    expect(text).toContain('Renée Lukasz');
    expect(text).toContain('“quoted”');
    expect(text).toContain('—');
    expect(text).toContain('->');
    expect(text).toContain('Ceská Tech');
    expect(text).toContain('Cut latency by 40%');
    expect(text).not.toContain('•   •');
  });

  it('pushes orphan section headings cleanly to page 2 in the rendered PDF', async () => {
    const base = createBlankResume();

    // Build a dense experience list that fills page 1 right to the orphan threshold,
    // followed by EDUCATION. Verify across the page boundary that EDUCATION is never stranded
    // alone at the bottom of page 1 without its institution text.
    let verifiedPage2Push = false;
    for (let count = 8; count <= 14; count++) {
      const experience = Array.from({ length: count }, (_, i) => ({
        id: `exp-${i + 1}`,
        role: `Senior Systems Engineer ${i + 1}`,
        company: `Acme Infrastructure ${i + 1}`,
        location: 'Remote',
        dateRange: `20${11 + i} – 20${12 + i}`,
        bullets: [
          'Architected low-latency client-side PDF generation with zero external dependencies and full test coverage.',
          'Maintained deterministic reading order and strict Content Security Policy compliance across browsers.',
        ],
      }));

      const doc: ResumeDocument = {
        ...base,
        template: 'classic',
        pageSize: 'letter',
        density: 'standard',
        basics: {
          ...base.basics,
          fullName: 'Morgan Chen',
          headline: 'Staff Engineer',
          email: 'morgan@example.com',
        },
        experience,
        education: [
          {
            id: 'edu-1',
            institution: 'Pacific Institute of Technology',
            degree: 'M.S. in Computer Science',
            dates: '2011 – 2013',
            honors: '3.95 GPA',
          },
        ],
      };

      const result = await generateResumePdf(doc);
      const inspected = await inspectPdfWithPdfJs(result.bytes);
      const page1Text = inspected.pages[0]?.text ?? '';
      const page2Text = inspected.pages[1]?.text ?? '';

      // If EDUCATION appears on page 1, its institution MUST also appear on page 1 (never orphaned!)
      if (page1Text.includes('EDUCATION')) {
        expect(page1Text).toContain('Pacific Institute of Technology');
      }
      if (inspected.pages.length >= 2 && page2Text.includes('EDUCATION')) {
        expect(page1Text).not.toContain('EDUCATION');
        expect(page2Text).toContain('Pacific Institute of Technology');
        verifiedPage2Push = true;
      }
    }

    expect(verifiedPage2Push).toBe(true);
  });

  it('supports A4 page dimensions and Minimal + Compact templates cleanly', async () => {
    const sample = createSampleResume();
    const a4Minimal = await generateResumePdf({ ...sample, template: 'minimal', pageSize: 'a4' });
    const inspectedA4 = await inspectPdfWithPdfJs(a4Minimal.bytes);
    expect(inspectedA4.pages[0]?.widthPt).toBeCloseTo(595.28, 0);
    expect(inspectedA4.pages[0]?.heightPt).toBeCloseTo(841.89, 0);

    const compactPdf = await generateResumePdf({
      ...sample,
      template: 'compact',
      density: 'compact',
    });
    expect(compactPdf.pageCount).toBe(1);
  });
});
