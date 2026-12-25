import { describe, expect, it } from 'vite-plus/test';
import {
  SUITE_NAME,
  SUITE_ROUTES,
  SUITE_TOOLS,
  SUITE_TOOL_CATEGORIES,
  getRouteTitle,
  getToolById,
  groupToolsByCategory,
  type ToolMeta,
} from './index.ts';

describe('tools registry and canonical Tool Categories', () => {
  it('defines the 5 canonical Tool Categories in stable order', () => {
    expect(SUITE_TOOL_CATEGORIES).toEqual([
      { id: 'pdf', label: 'PDF' },
      { id: 'documents', label: 'Documents & Text' },
      { id: 'images', label: 'Images & Photos' },
      { id: 'video', label: 'Video' },
      { id: 'privacy', label: 'Privacy & Security' },
    ]);
  });

  it('keeps SUITE_TOOLS Shell metadata lean without index-only summaries or formats', () => {
    for (const tool of SUITE_TOOLS) {
      const keys = Object.keys(tool);
      expect(keys).toHaveLength(4);
      expect(new Set(keys)).toEqual(new Set(['category', 'id', 'name', 'route']));
    }
  });

  it('groups registered Tools into non-empty canonical categories and omits empty categories', () => {
    const groups = groupToolsByCategory();
    expect(groups.map((group) => group.category.id)).toEqual([
      'pdf',
      'documents',
      'images',
      'video',
      'privacy',
    ]);
    expect(groups.map((group) => group.category.label)).toEqual([
      'PDF',
      'Documents & Text',
      'Images & Photos',
      'Video',
      'Privacy & Security',
    ]);
    expect(groups[0]?.tools.map((t) => t.id)).toEqual([
      'pdf',
      'pdf-compress',
      'pdf-to-image',
      'pdf-to-md',
      'sign',
      'fill',
    ]);
    expect(groups[1]?.tools.map((t) => t.id)).toEqual(['invoice', 'resume', 'ocr']);
    expect(groups[2]?.tools.map((t) => t.id)).toEqual([
      'compress',
      'edit',
      'passport',
      'stitch',
      'scan',
      'bg',
    ]);
    expect(groups[3]?.tools.map((t) => t.id)).toEqual(['gif', 'video']);
    expect(groups[4]?.tools.map((t) => t.id)).toEqual(['lock']);
  });

  it('preserves canonical category order regardless of input order when all 5 categories are populated', () => {
    const sampleTools: readonly ToolMeta[] = [
      { id: 'lock', route: '/lock', name: 'Secret Locker', category: 'privacy' },
      { id: 'edit', route: '/edit', name: 'Video Sample', category: 'video' },
      { id: 'compress', route: '/compress', name: 'Docs Sample', category: 'documents' },
      { id: 'pdf', route: '/pdf', name: 'PDF Organizer & Redactor', category: 'pdf' },
      { id: 'compress', route: '/compress', name: 'Image Compress', category: 'images' },
    ];

    const groups = groupToolsByCategory(sampleTools);
    expect(groups.map((group) => group.category.id)).toEqual([
      'pdf',
      'documents',
      'images',
      'video',
      'privacy',
    ]);
  });

  it('derives canonical routes and route titles', () => {
    expect(SUITE_ROUTES).toEqual([
      '/',
      '/about',
      '/pdf',
      '/pdf-compress',
      '/pdf-to-image',
      '/pdf-to-md',
      '/sign',
      '/fill',
      '/invoice',
      '/resume',
      '/ocr',
      '/compress',
      '/edit',
      '/passport',
      '/stitch',
      '/scan',
      '/bg',
      '/gif',
      '/video',
      '/lock',
    ]);
    expect(getRouteTitle('/')).toBe(SUITE_NAME);
    expect(getRouteTitle('/about')).toBe(`About · ${SUITE_NAME}`);
    expect(getRouteTitle('/pdf')).toBe(`PDF Organizer & Redactor · ${SUITE_NAME}`);
    expect(getRouteTitle('/pdf-compress')).toBe(`PDF Size Compressor · ${SUITE_NAME}`);
    expect(getRouteTitle('/pdf-to-image')).toBe(`PDF to Image · ${SUITE_NAME}`);
    expect(getRouteTitle('/pdf-to-md')).toBe(`PDF to Markdown · ${SUITE_NAME}`);
    expect(getRouteTitle('/sign')).toBe(`PDF Signer & Date Stamper · ${SUITE_NAME}`);
    expect(getRouteTitle('/fill')).toBe(`PDF Form Filler · ${SUITE_NAME}`);
    expect(getRouteTitle('/invoice')).toBe(`Invoice & Receipt Generator · ${SUITE_NAME}`);
    expect(getRouteTitle('/resume')).toBe(`Resume / CV Builder · ${SUITE_NAME}`);
    expect(getRouteTitle('/ocr')).toBe(`Image & PDF OCR · ${SUITE_NAME}`);
    expect(getRouteTitle('/passport')).toBe(`Passport & ID Photo Sheet Maker · ${SUITE_NAME}`);
    expect(getRouteTitle('/stitch')).toBe(`Screenshot Stitcher & ID Sheet · ${SUITE_NAME}`);
    expect(getRouteTitle('/scan')).toBe(`Document & Receipt Scanner · ${SUITE_NAME}`);
    expect(getRouteTitle('/bg')).toBe(`Background Remover · ${SUITE_NAME}`);
    expect(getRouteTitle('/gif')).toBe(`Video to GIF & Frames · ${SUITE_NAME}`);
    expect(getRouteTitle('/video')).toBe(`Video Trimmer & Compressor · ${SUITE_NAME}`);
    expect(getRouteTitle('/unknown')).toBe(SUITE_NAME);
    expect(getToolById('scan').category).toBe('images');
    expect(getToolById('bg').category).toBe('images');
    expect(getToolById('video').category).toBe('video');
    expect(getToolById('sign').category).toBe('pdf');
    expect(getToolById('fill').category).toBe('pdf');
    expect(getToolById('invoice').category).toBe('documents');
    expect(getToolById('resume').category).toBe('documents');
    expect(getToolById('ocr').category).toBe('documents');
    expect(getToolById('lock').category).toBe('privacy');
    expect(getToolById('pdf-compress').category).toBe('pdf');
    expect(getToolById('pdf-to-image').category).toBe('pdf');
    expect(getToolById('pdf-to-md').category).toBe('pdf');
    expect(getToolById('passport').category).toBe('images');
    expect(getToolById('stitch').category).toBe('images');
    expect(getToolById('gif').category).toBe('video');
  });
});
