import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import ActionExportBar from './ActionExportBar.vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ActionExportBar', () => {
  it('blocks download anchor clicks and sets aria-disabled when disabled is true', async () => {
    const view = render(ActionExportBar, {
      props: {
        downloadUrl: 'blob:test-export',
        downloadName: 'output.png',
        downloadLabel: 'Download PNG',
        disabled: true,
      },
    });

    const link = screen.getByRole('link', { name: 'Download PNG' });
    expect(link.getAttribute('aria-disabled')).toBe('true');

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(view.emitted().downloaded).toBeUndefined();

    await view.rerender({
      downloadUrl: 'blob:test-export',
      downloadName: 'output.png',
      downloadLabel: 'Download PNG',
      disabled: false,
    });

    expect(link.getAttribute('aria-disabled')).toBeNull();
    await fireEvent.click(link);
    expect(view.emitted().downloaded).toHaveLength(1);
  });

  it('sanitizes download attribute filenames against path traversal, bidi chars, and reserved names', () => {
    render(ActionExportBar, {
      props: {
        downloadUrl: 'blob:test-export',
        downloadName: '../../CON\u202e.pdf',
        downloadLabel: 'Download PDF',
      },
    });

    const link = screen.getByRole('link', { name: 'Download PDF' });
    expect(link.getAttribute('download')).toBe('_CON.pdf');
  });

  it('defaults framed to true with edge-to-edge mobile sticky + desktop card framing and allows opting out with framed=false', async () => {
    const view = render(ActionExportBar, {
      props: {
        clearLabel: 'Reset',
      },
    });

    const bar = view.container.firstElementChild;
    expect(bar).toBeTruthy();
    expect(bar?.className).toContain('sticky');
    expect(bar?.className).toContain('bottom-0');
    expect(bar?.className).toContain('z-20');
    expect(bar?.className).toContain('-mx-5');
    expect(bar?.className).toContain('px-5');
    expect(bar?.className).toContain('md:static');
    expect(bar?.className).toContain('md:mx-0');
    expect(bar?.className).toContain('md:rounded-lg');
    expect(bar?.className).toContain('md:border');

    await view.rerender({
      clearLabel: 'Reset',
      framed: false,
    });

    expect(bar?.className).not.toContain('sticky');
    expect(bar?.className).not.toContain('-mx-5');
    expect(bar?.className).not.toContain('md:border');
  });

  it('renders primary slot actions before secondary outline download and Share actions', () => {
    const shareFile = new File(['hello'], 'doc.pdf', { type: 'application/pdf' });
    const origCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare');
    const origShare = Object.getOwnPropertyDescriptor(navigator, 'share');
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn(() => true),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn(async () => {}),
    });

    try {
      render(ActionExportBar, {
        props: {
          downloadUrl: 'blob:secondary-export',
          downloadName: 'notes.md',
          downloadLabel: 'Download .md',
          downloadVariant: 'outline',
          shareFile,
          clearLabel: 'Reset',
        },
        slots: {
          default: '<button type="button">Export PDF</button>',
        },
      });

      const primaryBtn = screen.getByRole('button', { name: 'Export PDF' });
      const secondaryDownload = screen.getByRole('link', { name: 'Download .md' });
      const shareBtn = screen.getByRole('button', { name: 'Share' });
      const clearBtn = screen.getByRole('button', { name: 'Reset' });

      expect(primaryBtn.compareDocumentPosition(secondaryDownload)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(secondaryDownload.compareDocumentPosition(shareBtn)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(shareBtn.compareDocumentPosition(clearBtn)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    } finally {
      if (origCanShare) {
        Object.defineProperty(navigator, 'canShare', origCanShare);
      } else {
        Reflect.deleteProperty(navigator, 'canShare');
      }
      if (origShare) {
        Object.defineProperty(navigator, 'share', origShare);
      } else {
        Reflect.deleteProperty(navigator, 'share');
      }
    }
  });
});
