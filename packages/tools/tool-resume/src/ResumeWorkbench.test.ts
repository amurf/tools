import { evaluateGuardrails, type DeviceProfile } from '@suite/core';
import { cleanup, render, screen, within } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import ResumeWorkbench from './ResumeWorkbench.vue';
import { createBlankResume, serializeResumeJson } from './resume-schema.ts';
import { RESUME_GUARDRAIL_POLICY } from './useResumeWorkbench.ts';

afterEach(() => {
  cleanup();
});

function renderWorkbench() {
  return render(ResumeWorkbench);
}

function getInputValue(label: string): string {
  const el = screen.getByLabelText<HTMLInputElement>(label);
  return el.value;
}

describe('ResumeWorkbench UI', () => {
  it('opens onto structured editor + live preview with header import, blank-state Load sample, live editing, and 1-click Reset', async () => {
    const user = userEvent.setup();
    renderWorkbench();

    const header = screen.getByRole('banner');
    expect(
      within(header).getByRole('heading', { level: 1, name: 'Resume / CV Builder' }),
    ).toBeTruthy();
    expect(within(header).getByLabelText('Import .resume.json', { exact: true })).toBeTruthy();
    expect(within(header).getByRole('radiogroup', { name: 'Workspace view' })).toBeTruthy();
    expect(screen.getByText(/Stays on your device/i)).toBeTruthy();

    // Redundant Start blank button and duplicate card-header Shown/Hidden buttons are gone
    expect(screen.queryByRole('button', { name: 'Start blank' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Shown' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hidden' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Wipe' })).toBeNull();

    // Load sample appears in blank state, populates editor, and disappears once content exists
    await user.click(screen.getByRole('button', { name: 'Load sample' }));
    expect(screen.queryByRole('button', { name: 'Load sample' })).toBeNull();

    const nameInput = screen.getByLabelText<HTMLInputElement>('Full name');
    expect(nameInput.value).toBe('Jordan Ellis');

    // Success toast uses success tone
    const loadToast = screen.getByRole('status');
    expect(loadToast.textContent).toMatch(/Sample resume loaded/i);
    expect(loadToast.className).toContain('suite-toast-success');

    // Live preview reflects sample content on bg-paper white sheet
    const preview = screen.getByRole('region', { name: 'Live resume preview' });
    expect(within(preview).getByText('Jordan Ellis')).toBeTruthy();
    expect(within(preview).getByText('Cascadia Cloud Systems')).toBeTruthy();
    const pageSheet = within(preview).getByRole('article', { name: /Resume page 1/i });
    expect(pageSheet.className).toContain('bg-paper');
    expect(pageSheet.className).toContain('aspect-[8.5/11]');

    // Edit full name live
    await user.clear(nameInput);
    await user.type(nameInput, 'Casey Rivera');
    expect(within(preview).getByText('Casey Rivera')).toBeTruthy();

    // 1-click Reset clears all personal fields, restores blank-state Load sample, and uses neutral toast tone
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(getInputValue('Full name')).toBe('');
    expect(within(preview).queryByText('Casey Rivera')).toBeNull();
    expect(screen.getByRole('button', { name: 'Load sample' })).toBeTruthy();

    const resetToast = screen.getByRole('status');
    expect(resetToast.textContent).toMatch(/reset/i);
    expect(resetToast.className).toContain('suite-toast-default');
  });

  it('switches templates, page sizes, spacing density, uses mobile-safe inputs, and warns calmly on non-Latin glyphs', async () => {
    const user = userEvent.setup();
    renderWorkbench();

    await user.click(screen.getByRole('button', { name: 'Load sample' }));

    // Switch template to Minimal, page size to A4, and spacing density to Compact
    await user.click(screen.getByRole('radio', { name: 'Minimal' }));
    await user.click(screen.getByRole('radio', { name: 'A4' }));
    const spacingGroup = screen.getByRole('radiogroup', { name: 'Spacing' });
    await user.click(within(spacingGroup).getByRole('radio', { name: 'Compact' }));

    expect(screen.getByText(/Minimal · A4/i)).toBeTruthy();
    const preview = screen.getByRole('region', { name: 'Live resume preview' });
    const pageSheet = within(preview).getByRole('article', { name: /Resume page 1/i });
    expect(pageSheet.className).toContain('aspect-[210/297]');

    // Summary textarea and Experience/Project bullet inputs use mobile-safe typography (>= 14px / text-sm)
    const summaryInput = screen.getByLabelText('Summary text');
    expect(summaryInput.className).toContain('text-sm');
    const expBullet = screen.getByLabelText('Experience 1 bullet 1');
    expect(expBullet.className).toContain('text-sm');
    const projBullet = screen.getByLabelText('Project 1 bullet 1');
    expect(projBullet.className).toContain('text-sm');

    // Enter non-Latin characters -> calm inline WinAnsi glyph warning appears
    await user.type(summaryInput, ' 東京 office');
    expect(screen.getByText(/standard PDF-14 fonts/i)).toBeTruthy();
  });

  it('imports a valid .resume.json file and rejects malformed JSON cleanly', async () => {
    const user = userEvent.setup();
    renderWorkbench();

    const fileInput = screen.getByLabelText('Import .resume.json', { exact: true });

    // Reject malformed JSON cleanly
    const badFile = new File(['{ broken'], 'broken.resume.json', { type: 'application/json' });
    await user.upload(fileInput, badFile);
    expect(screen.getByRole('alert').textContent).toMatch(/not valid json/i);

    // Import valid schemaVersion: 1 JSON
    const base = createBlankResume();
    const validJson = serializeResumeJson({
      ...base,
      basics: {
        ...base.basics,
        fullName: 'Robin Park',
        headline: 'Design Systems Engineer',
        email: 'robin@example.com',
      },
      summary: 'Crafts accessible component libraries.',
    });
    const goodFile = new File([validJson], 'robin.resume.json', { type: 'application/json' });
    await user.upload(fileInput, goodFile);

    expect(getInputValue('Full name')).toBe('Robin Park');
    const preview = screen.getByRole('region', { name: 'Live resume preview' });
    expect(within(preview).getByText('Robin Park')).toBeTruthy();
  });

  it('reorders and toggles sections cleanly in the live preview', async () => {
    const user = userEvent.setup();
    renderWorkbench();
    await user.click(screen.getByRole('button', { name: 'Load sample' }));

    const preview = screen.getByRole('region', { name: 'Live resume preview' });
    const getHeadingOrder = () =>
      within(preview)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent.trim());

    expect(getHeadingOrder().slice(0, 2)).toEqual(['SUMMARY', 'EXPERIENCE']);

    // Reorder Summary down below Experience via inspector control
    await user.click(screen.getByRole('button', { name: 'Move Summary down' }));
    expect(getHeadingOrder().slice(0, 2)).toEqual(['EXPERIENCE', 'SUMMARY']);

    // Hide Summary section via inspector switch
    const summarySwitch = screen.getByRole('switch', { name: 'Show Summary' });
    await user.click(summarySwitch);
    expect(within(preview).queryByText('SUMMARY')).toBeNull();
  });

  it('preserves trailing commas and spaces while typing multi-word skills and lets optional sections collapse with items', async () => {
    const user = userEvent.setup();
    renderWorkbench();

    await user.click(screen.getByRole('button', { name: 'Load sample' }));

    // Typing comma-separated multi-word skills must not snap back or eat spaces/commas
    const skillsInput = screen.getByLabelText<HTMLInputElement>('Skill group 1 items');
    await user.clear(skillsInput);
    await user.type(skillsInput, 'TypeScript, ');
    expect(skillsInput.value).toBe('TypeScript, ');
    await user.type(skillsInput, 'Machine ');
    expect(skillsInput.value).toBe('TypeScript, Machine ');
    await user.type(skillsInput, 'Learning, Vue 3');
    expect(skillsInput.value).toBe('TypeScript, Machine Learning, Vue 3');
    // Backspacing the last skill to leave a trailing comma and space must not snap back
    await user.type(skillsInput, '{backspace}{backspace}{backspace}{backspace}{backspace}');
    expect(skillsInput.value).toBe('TypeScript, Machine Learning, ');
    await user.type(skillsInput, 'Vue 3');
    expect(skillsInput.value).toBe('TypeScript, Machine Learning, Vue 3');

    const preview = screen.getByRole('region', { name: 'Live resume preview' });
    expect(within(preview).getByText(/TypeScript, Machine Learning, Vue 3/)).toBeTruthy();

    // Projects section has items in sample resume and starts expanded, then collapses on click
    const projectsSection = screen.getByRole('region', { name: 'Projects' });
    const toggleBtn = within(projectsSection).getByRole('button', { name: /Collapse/i });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');

    await user.click(toggleBtn);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(within(projectsSection).queryByRole('button', { name: '+ Add project' })).toBeNull();
  });
});

describe('RESUME_GUARDRAIL_POLICY', () => {
  const devices: readonly DeviceProfile[] = [
    { isMobile: true, isIosSafari: true },
    { isMobile: false, isIosSafari: false },
  ];
  const noFatalFlags = {
    exceedsIosCanvasLimit: false,
    shouldClampCanvasEdge: false,
    clampMaxEdgePx: null,
    useArmoredTextBlock: false,
    exceedsLosslessBypassLimit: false,
  };

  it('evaluates exact ATS 3-page threshold identically on mobile and desktop with no fatal flags', () => {
    for (const device of devices) {
      const atLimit = evaluateGuardrails(RESUME_GUARDRAIL_POLICY, {
        device,
        pageCount: 3,
      });
      expect(atLimit.hasSoftWarning).toBe(false);
      expect(atLimit.softWarnings).toEqual([]);
      expect(atLimit.fatalFlags).toEqual(noFatalFlags);
      expect(atLimit.canProceedWithOverride).toBe(true);

      const overLimit = evaluateGuardrails(RESUME_GUARDRAIL_POLICY, {
        device,
        pageCount: 4,
      });
      expect(overLimit.softWarnings).toEqual([
        {
          code: 'RESUME_PAGES',
          message: 'Resume exceeds 3 pages; most ATS parsers and recruiters prefer 1–2 pages.',
        },
      ]);
      expect(overLimit.fatalFlags).toEqual(noFatalFlags);
      expect(overLimit.canProceedWithOverride).toBe(true);
    }
  });
});
