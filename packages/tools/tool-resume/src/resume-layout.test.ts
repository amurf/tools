import { describe, expect, it } from 'vite-plus/test';
import {
  planResumeLayout,
  wrapTextLines,
  type PlannedDrawOp,
  type PlannedTextOp,
} from './resume-layout.ts';
import { createBlankResume, createSampleResume, type ResumeDocument } from './resume-schema.ts';

function fixedMeasurer(text: string): number {
  return text.length * 6;
}

function isSectionHeadingOp(op: PlannedDrawOp): op is PlannedTextOp {
  return op.type === 'text' && op.role === 'section-heading';
}

function getLastPageMinY(plan: ReturnType<typeof planResumeLayout>): number {
  const lastPage = plan.pages.at(-1);
  if (!lastPage) return 0;
  return Math.min(
    ...lastPage.ops.filter((op): op is PlannedTextOp => op.type === 'text').map((op) => op.y),
  );
}

describe('resume-layout deterministic pagination and templates', () => {
  it('wraps long paragraphs cleanly within maxWidth without dropping words', () => {
    const lines = wrapTextLines(
      'Built resilient offline-first web applications with strict zero-egress CSP policies.',
      180, // 30 chars max per line
      10,
      'regular',
      fixedMeasurer,
    );
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const line of lines) {
      expect(fixedMeasurer(line)).toBeLessThanOrEqual(180);
    }
    expect(lines.join(' ')).toBe(
      'Built resilient offline-first web applications with strict zero-egress CSP policies.',
    );
  });

  it('supports US Letter and A4 dimensions and all 3 single-column templates', () => {
    const sample = createSampleResume();

    const letterClassic = planResumeLayout({ ...sample, template: 'classic', pageSize: 'letter' });
    expect(letterClassic.pageWidthPt).toBe(612);
    expect(letterClassic.pageHeightPt).toBe(792);
    expect(letterClassic.fontFamily).toBe('serif');
    expect(letterClassic.pages.length).toBeGreaterThanOrEqual(1);

    const a4Minimal = planResumeLayout({ ...sample, template: 'minimal', pageSize: 'a4' });
    expect(a4Minimal.pageWidthPt).toBeCloseTo(595.28, 2);
    expect(a4Minimal.pageHeightPt).toBeCloseTo(841.89, 2);
    expect(a4Minimal.fontFamily).toBe('sans');

    const compactLayout = planResumeLayout({
      ...sample,
      template: 'compact',
      density: 'compact',
    });
    const relaxedLayout = planResumeLayout({
      ...sample,
      template: 'classic',
      density: 'relaxed',
    });
    expect(compactLayout.fontFamily).toBe('sans');
    // Compact layout uses tighter vertical pacing than relaxed (fewer pages or higher final Y bottom coordinate)
    expect(
      compactLayout.pages.length < relaxedLayout.pages.length ||
        (compactLayout.pages.length === relaxedLayout.pages.length &&
          getLastPageMinY(compactLayout) > getLastPageMinY(relaxedLayout)),
    ).toBe(true);
  });

  it('honors sectionOrder and sectionVisibility toggles', () => {
    const sample = createSampleResume();
    const customized: ResumeDocument = {
      ...sample,
      sectionOrder: ['skills', 'education', 'experience', 'summary', 'projects', 'certifications'],
      sectionVisibility: {
        ...sample.sectionVisibility,
        summary: false,
        certifications: false,
      },
    };

    const plan = planResumeLayout(customized);
    const headings = plan.pages.flatMap((page) =>
      page.ops.filter(isSectionHeadingOp).map((op) => op.text),
    );
    expect(headings).toEqual(['SKILLS', 'EDUCATION', 'EXPERIENCE', 'PROJECTS']);
  });

  it('prevents orphan section headings by pushing a heading near the bottom of page 1 to page 2', () => {
    const base = createBlankResume();
    let hitEducationOnPage2 = false;

    // Sweep entry counts across the page-1 -> page-2 boundary to hit the exact orphan zone
    for (let count = 8; count <= 14; count++) {
      const experience = Array.from({ length: count }, (_, i) => ({
        id: `exp-${i + 1}`,
        role: `Senior Systems Engineer ${i + 1}`,
        company: `Example Corporation ${i + 1}`,
        location: 'Remote',
        dateRange: `20${12 + i} – 20${13 + i}`,
        bullets: [
          'Delivered deterministic client-side pipelines with zero external network calls and thorough unit test coverage.',
          'Improved startup latency and memory hygiene across desktop and mobile Safari viewports.',
        ],
      }));

      const doc: ResumeDocument = {
        ...base,
        template: 'classic',
        pageSize: 'letter',
        density: 'standard',
        basics: {
          ...base.basics,
          fullName: 'Taylor Nguyen',
          headline: 'Principal Engineer',
          email: 'taylor@example.com',
        },
        experience,
        education: [
          {
            id: 'edu-1',
            institution: 'State University',
            degree: 'B.S. in Computer Science',
            dates: '2012 – 2016',
            honors: 'Summa Cum Laude',
          },
        ],
      };

      const plan = planResumeLayout(doc);
      if (plan.pages.length >= 2) {
        const page2Headings = plan.pages[1]?.ops.filter(isSectionHeadingOp).map((op) => op.text);
        if (page2Headings?.includes('EDUCATION')) {
          hitEducationOnPage2 = true;
        }
      }

      // Every section heading on any page MUST be followed by at least one non-heading text op on the SAME page!
      for (const page of plan.pages) {
        const textOps = page.ops.filter((op) => op.type === 'text');
        for (let i = 0; i < textOps.length; i++) {
          const op = textOps[i];
          if (op?.role === 'section-heading') {
            const remainingTextOnPage = textOps.slice(i + 1);
            expect(
              remainingTextOnPage.length,
              `Orphan section heading "${op.text}" stranded at bottom of page ${page.pageNumber} (count=${count})`,
            ).toBeGreaterThan(0);
            expect(remainingTextOnPage[0]?.role).not.toBe('section-heading');
          }
        }
      }
    }

    expect(hitEducationOnPage2).toBe(true);
  });

  it('emits clickable mailto: and https:// link targets in strict single-column top-to-bottom order', () => {
    const sample = createSampleResume();
    const plan = planResumeLayout(sample);
    const linkOps = plan.pages.flatMap((p) =>
      p.ops.filter((op) => op.type === 'text' && Boolean(op.linkUrl)),
    );
    const urls = linkOps.map((op) => (op.type === 'text' ? op.linkUrl : ''));
    expect(urls).toContain('mailto:jordan.ellis@example.com');
    expect(urls).toContain('https://jordanellis.example.dev/');
    expect(urls).toContain('https://github.com/jordan-ellis');

    // On each page, text y-coordinates must be monotonically non-increasing (top-to-bottom in PDF coords)
    for (const page of plan.pages) {
      let prevY = Number.POSITIVE_INFINITY;
      for (const op of page.ops) {
        if (op.type === 'text') {
          expect(op.y).toBeLessThanOrEqual(prevY + 0.01);
          prevY = op.y;
        }
      }
    }
  });
});
