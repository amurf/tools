import { describe, expect, it } from 'vite-plus/test';
import {
  reconstructMarkdown,
  type ExtractedPdfPage,
  type PdfTextSpan,
} from './layout-reconstructor.ts';

function span(
  str: string,
  x: number,
  y: number,
  opts: {
    width?: number;
    fontSize?: number;
    fontName?: string;
    fontFamily?: string;
  } = {},
): PdfTextSpan {
  const fontSize = opts.fontSize ?? 11;
  return {
    str,
    x,
    y,
    width: opts.width ?? Math.max(4, str.length * fontSize * 0.52),
    height: fontSize,
    fontSize,
    fontName: opts.fontName ?? 'Helvetica',
    fontFamily: opts.fontFamily ?? 'sans-serif',
  };
}

function page(
  pageNumber: number,
  spans: readonly PdfTextSpan[],
  width = 612,
  height = 792,
): ExtractedPdfPage {
  return { pageNumber, width, height, spans };
}

describe('reconstructMarkdown — positional layout reconstructor', () => {
  it('infers body font size via character-weighted histogram and maps larger lines to #, ##, ###', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [
        span('Quarterly Architecture Review', 72, 720, {
          fontSize: 22,
          fontName: 'Helvetica-Bold',
        }),
        span('1. System Overview', 72, 680, { fontSize: 16, fontName: 'Helvetica-Bold' }),
        span(
          'This document describes the local-first architecture used across amrf/Tools.',
          72,
          652,
          { fontSize: 11 },
        ),
        span(
          'All parsing and rendering execute strictly on the user device with zero network calls.',
          72,
          636,
          { fontSize: 11 },
        ),
        span('Memory Isolation', 72, 600, { fontSize: 13.5, fontName: 'Helvetica-Bold' }),
        span(
          'Ephemeral web workers terminate immediately once document extraction finishes.',
          72,
          576,
          { fontSize: 11 },
        ),
      ]),
    ];

    const result = reconstructMarkdown(pages);

    expect(result.markdown).toBe(
      [
        '# Quarterly Architecture Review',
        '',
        '## 1. System Overview',
        '',
        'This document describes the local-first architecture used across amrf/Tools. All parsing and rendering execute strictly on the user device with zero network calls.',
        '',
        '### Memory Isolation',
        '',
        'Ephemeral web workers terminate immediately once document extraction finishes.',
      ].join('\n'),
    );
    expect(result.stats.headingCount).toBe(3);
    expect(result.stats.pagesProcessed).toBe(1);
    expect(result.stats.words).toBeGreaterThan(30);
    expect(result.stats.estimatedTokens).toBeGreaterThan(30);
  });

  it('detects inline bold, italic, bold-italic, inline code runs, and fenced monospace code blocks', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [
        span('Use ', 72, 700, { width: 22 }),
        span('strict mode', 94, 700, { width: 58, fontName: 'Helvetica-Bold' }),
        span(' with ', 152, 700, { width: 28 }),
        span('zero egress', 180, 700, { width: 56, fontName: 'Helvetica-Oblique' }),
        span(' and ', 236, 700, { width: 24 }),
        span('critical alert', 260, 700, { width: 64, fontName: 'Helvetica-BoldOblique' }),
        span(' via ', 324, 700, { width: 20 }),
        span('pnpm verify', 344, 700, { width: 66, fontName: 'Courier', fontFamily: 'monospace' }),
        span('.', 410, 700, { width: 4 }),
        // Fenced code block (consecutive monospace lines with relative indentation)
        span('function greet(name: string) {', 72, 660, {
          fontName: 'Courier',
          fontFamily: 'monospace',
        }),
        span('return `hello ${name}`;', 86, 646, {
          fontName: 'Courier',
          fontFamily: 'monospace',
        }),
        span('}', 72, 632, {
          fontName: 'Courier',
          fontFamily: 'monospace',
        }),
      ]),
    ];

    const result = reconstructMarkdown(pages);

    expect(result.markdown).toBe(
      [
        'Use **strict mode** with *zero egress* and ***critical alert*** via `pnpm verify`.',
        '',
        '```',
        'function greet(name: string) {',
        '  return `hello ${name}`;',
        '}',
        '```',
      ].join('\n'),
    );
    expect(result.stats.codeBlockCount).toBe(1);
    expect(result.blocks).toContainEqual({
      kind: 'code',
      content: 'function greet(name: string) {\n  return `hello ${name}`;\n}',
    });
  });

  it('rejoins soft line-wraps, de-hyphenates split words, and normalizes bullet and numbered lists', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [
        span('Local extraction performs auto-', 72, 720),
        span('matic layout recovery and keeps self-', 72, 705),
        span('Hosted fonts isolated.', 72, 690),
        // Bullet list with diverse glyphs, wrapped continuation, and nested sub-bullet
        span('• Zero server uploads during', 72, 650),
        span('document conversion.', 84, 636),
        span('◦ Nested detail item', 96, 622),
        span('▪ Instant offline execution', 72, 608),
        // Numbered list with 1. and a) styles
        span('1. Drop any PDF file', 72, 570),
        span('2. Adjust options', 72, 556),
        span('a) Copy or download Markdown', 72, 542),
      ]),
    ];

    const result = reconstructMarkdown(pages);

    expect(result.markdown).toBe(
      [
        'Local extraction performs automatic layout recovery and keeps self-Hosted fonts isolated.',
        '',
        '- Zero server uploads during document conversion.',
        '  - Nested detail item',
        '- Instant offline execution',
        '',
        '1. Drop any PDF file',
        '2. Adjust options',
        '3. Copy or download Markdown',
      ].join('\n'),
    );
    expect(result.stats.listItemCount).toBe(6);
  });

  it('groups aligned multi-column row bands into GFM tables and respects detectTables toggle', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [
        span('Budget Summary', 72, 720, { fontSize: 16, fontName: 'Helvetica-Bold' }),
        // Table header row (y = 680)
        span('Tool', 72, 680, { width: 32, fontName: 'Helvetica-Bold' }),
        span('Route', 220, 680, { width: 38, fontName: 'Helvetica-Bold' }),
        span('Budget', 380, 680, { width: 42, fontName: 'Helvetica-Bold' }),
        // Row 1 (y = 662)
        span('PDF Organizer', 72, 662, { width: 80 }),
        span('/pdf', 220, 662, { width: 24 }),
        span('<= 200 KB', 380, 662, { width: 56 }),
        // Row 2 (y = 644) with literal pipe in cell
        span('Secret | Locker', 72, 644, { width: 84 }),
        span('/lock', 220, 644, { width: 28 }),
        span('<= 200 KB', 380, 644, { width: 56 }),
      ]),
    ];

    const withTables = reconstructMarkdown(pages, { detectTables: true });
    expect(withTables.markdown).toBe(
      [
        '# Budget Summary',
        '',
        '| Tool | Route | Budget |',
        '| --- | --- | --- |',
        '| PDF Organizer | /pdf | <= 200 KB |',
        '| Secret \\| Locker | /lock | <= 200 KB |',
      ].join('\n'),
    );
    expect(withTables.stats.tableCount).toBe(1);
    expect(withTables.blocks).toContainEqual({
      kind: 'table',
      headers: ['Tool', 'Route', 'Budget'],
      rows: [
        ['PDF Organizer', '/pdf', '<= 200 KB'],
        ['Secret | Locker', '/lock', '<= 200 KB'],
      ],
    });

    const withoutTables = reconstructMarkdown(pages, { detectTables: false });
    expect(withoutTables.stats.tableCount).toBe(0);
    expect(withoutTables.markdown).not.toContain('| --- |');
  });

  it('strips repeating top/bottom running headers, footers, and page numbers when enabled', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [
        span('Acme Confidential — Internal Draft', 72, 760, { fontSize: 9 }),
        span('Chapter One', 72, 680, { fontSize: 18, fontName: 'Helvetica-Bold' }),
        span('First chapter body paragraph.', 72, 648),
        span('Page 1 of 3', 280, 32, { fontSize: 9 }),
      ]),
      page(2, [
        span('Acme Confidential — Internal Draft', 72, 760, { fontSize: 9 }),
        span('Second page content continues here.', 72, 680),
        span('Page 2 of 3', 280, 32, { fontSize: 9 }),
      ]),
      page(3, [
        span('Acme Confidential — Internal Draft', 72, 760, { fontSize: 9 }),
        span('Final page conclusion text.', 72, 680),
        span('Page 3 of 3', 280, 32, { fontSize: 9 }),
      ]),
    ];

    const stripped = reconstructMarkdown(pages, { stripHeadersFooters: true });
    expect(stripped.markdown).not.toContain('Acme Confidential');
    expect(stripped.markdown).not.toContain('Page 1 of 3');
    expect(stripped.markdown).not.toContain('Page 2 of 3');
    expect(stripped.markdown).not.toContain('Page 3 of 3');
    expect(stripped.markdown).toContain('# Chapter One');
    expect(stripped.markdown).toContain('First chapter body paragraph.');
    expect(stripped.markdown).toContain('Second page content continues here.');
    expect(stripped.markdown).toContain('Final page conclusion text.');
    expect(stripped.stats.strippedHeaderFooterLines).toBe(6);

    const kept = reconstructMarkdown(pages, { stripHeadersFooters: false });
    expect(kept.markdown).toContain('Acme Confidential');
    expect(kept.markdown).toContain('Page 2 of 3');
    expect(kept.stats.strippedHeaderFooterLines).toBe(0);
  });

  it('orders two-column layouts top-to-bottom per column without interleaving left and right prose', () => {
    // 612pt US Letter page; gutter around x = 290..322
    const pages: ExtractedPdfPage[] = [
      page(1, [
        // Full-width title spanning across center gutter
        span('Academic Paper: Local Privacy Systems', 120, 730, {
          width: 370,
          fontSize: 18,
          fontName: 'Helvetica-Bold',
        }),
        // Left column (x = 54..285)
        span('Left column opens with an introduction', 54, 680, { width: 225 }),
        span('explaining why browser sandboxes keep', 54, 666, { width: 225 }),
        span('sensitive files strictly on device.', 54, 652, { width: 210 }),
        span('Second left paragraph continues the', 54, 624, { width: 220 }),
        span('analysis of client-side execution.', 54, 610, { width: 215 }),
        // Right column (x = 325..558) at same y coordinates as left column
        span('Right column follows after the entire', 325, 680, { width: 225 }),
        span('left column finishes so readers never', 325, 666, { width: 225 }),
        span('see interleaved sentences across columns.', 325, 652, { width: 228 }),
        span('Closing remarks summarize benchmarks.', 325, 624, { width: 220 }),
      ]),
    ];

    const result = reconstructMarkdown(pages);

    const expectedOrder = [
      '# Academic Paper: Local Privacy Systems',
      'Left column opens with an introduction explaining why browser sandboxes keep sensitive files strictly on device.',
      'Second left paragraph continues the analysis of client-side execution.',
      'Right column follows after the entire left column finishes so readers never see interleaved sentences across columns.',
      'Closing remarks summarize benchmarks.',
    ].join('\n\n');

    expect(result.markdown).toBe(expectedOrder);
    expect(result.stats.tableCount).toBe(0);
  });

  it('supports optional page separators (---) and YAML frontmatter', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [span('Page one content.', 72, 700)]),
      page(2, [span('Page two content.', 72, 700)]),
    ];

    const result = reconstructMarkdown(pages, {
      includePageSeparators: true,
      includeFrontmatter: true,
      documentTitle: 'Contract "2026"',
    });

    expect(result.markdown).toBe(
      [
        '---',
        'title: "Contract \\"2026\\""',
        'pages: 2',
        '---',
        '',
        'Page one content.',
        '',
        '---',
        '',
        'Page two content.',
      ].join('\n'),
    );
    expect(result.blocks.some((b) => b.kind === 'hr')).toBe(true);
  });

  it('chooses a backtick fence longer than any backtick run when code contains both ``` and ~~~~', () => {
    const pages: ExtractedPdfPage[] = [
      page(1, [
        span('Example fenced snippet:', 72, 720),
        span('```', 72, 680, { fontName: 'Courier', fontFamily: 'monospace' }),
        span('~~~~', 72, 666, { fontName: 'Courier', fontFamily: 'monospace' }),
        span('echo "safe"', 72, 652, { fontName: 'Courier', fontFamily: 'monospace' }),
        span('````', 72, 638, { fontName: 'Courier', fontFamily: 'monospace' }),
      ]),
    ];

    const result = reconstructMarkdown(pages);

    expect(result.markdown).toBe(
      ['Example fenced snippet:', '', '`````', '```', '~~~~', 'echo "safe"', '````', '`````'].join(
        '\n',
      ),
    );
    expect(result.stats.codeBlockCount).toBe(1);
  });
});
