import { SUITE_REPO_URL } from '@suite/core';
import { cleanup, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import DiagnosticsBanner from './DiagnosticsBanner.vue';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DiagnosticsBanner', () => {
  it('renders allowlisted diagnostics markdown, copies debug info with confirmation toast, and builds scrubbed GitHub issue link', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    render(DiagnosticsBanner, {
      props: {
        input: {
          toolId: 'about',
          errorCode: 'MANUAL_REPORT',
          message: 'Diagnostics check from About page.',
          browser: 'Chrome 135',
          os: 'macOS 15.2',
          viewport: '1440x900',
          isOffline: false,
          isPWA: false,
        },
      },
    });

    expect(screen.getByText(/toolId: about/)).toBeTruthy();
    expect(screen.getByText(/errorCode: MANUAL_REPORT/)).toBeTruthy();

    const copyButton = screen.getByRole('button', { name: /copy debug info/i });
    await user.click(copyButton);

    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedText = writeText.mock.calls[0]?.[0] ?? '';
    expect(copiedText).toContain('- toolId: about');
    expect(copiedText).toContain('- errorCode: MANUAL_REPORT');
    expect(screen.getByRole('status').textContent).toContain('Scrubbed debug info copied.');

    const githubLink = screen.getByRole('link', { name: /report on github/i });
    const href = githubLink.getAttribute('href') ?? '';
    expect(href).toContain(`${SUITE_REPO_URL}/issues/new?`);
    const params = new URL(href).searchParams;
    expect(params.get('template')).toBe('bug_report.yml');
    expect(params.get('diagnostics')).toContain('- toolId: about');
  });
});
