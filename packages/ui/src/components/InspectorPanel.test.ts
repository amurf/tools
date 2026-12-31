import { defineComponent, h, onMounted, onUnmounted } from 'vue';
import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import InspectorPanel from './InspectorPanel.vue';

function stubMatchMedia(matchesDesktop: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('768px') ? matchesDesktop : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => true,
    })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('InspectorPanel', () => {
  it('mounts slot content strictly once on mobile dialog open and keeps desktop slot mounted when collapsed', async () => {
    const user = userEvent.setup();
    let activeMounts = 0;
    let totalMounts = 0;

    const ProbeChild = defineComponent({
      name: 'ProbeChild',
      setup() {
        onMounted(() => {
          activeMounts += 1;
          totalMounts += 1;
        });
        onUnmounted(() => {
          activeMounts -= 1;
        });
        return () => h('div', [h('input', { type: 'range', 'aria-label': 'Sample slider' })]);
      },
    });

    // Desktop viewport: slot mounts once and stays mounted when collapsed
    stubMatchMedia(true);
    const desktopView = render(InspectorPanel, {
      props: { title: 'Controls', collapsible: true, mobileOpen: true },
      slots: { default: () => h(ProbeChild) },
    });

    expect(activeMounts).toBe(1);
    expect(totalMounts).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Collapse Controls' }));
    // Slot must remain mounted (not unmounted via v-if)
    expect(activeMounts).toBe(1);
    expect(totalMounts).toBe(1);

    desktopView.unmount();
    expect(activeMounts).toBe(0);

    // Mobile viewport with mobileOpen=true: slot still mounts strictly once (inside dialog only)
    stubMatchMedia(false);
    render(InspectorPanel, {
      props: { title: 'Controls', mobileOpen: true },
      slots: { default: () => h(ProbeChild) },
    });

    expect(activeMounts).toBe(1);
    expect(screen.getAllByLabelText('Sample slider')).toHaveLength(1);
  });

  it('ignores mobile swipe-to-dismiss starting inside interactive controls or when dialog is scrolled', async () => {
    stubMatchMedia(false);

    const view = render(InspectorPanel, {
      props: { title: 'Controls', mobileOpen: true },
      slots: {
        default: '<input type="range" aria-label="Edge feather" />',
      },
    });

    const slider = screen.getByLabelText('Edge feather');
    await fireEvent.touchStart(slider, { touches: [{ clientY: 100 }] });
    await fireEvent.touchEnd(slider, { changedTouches: [{ clientY: 220 }] });
    expect(view.emitted()['update:mobileOpen']).toBeUndefined();

    // When scrolled down (scrollTop > 0), swiping down on header must NOT dismiss
    const dialog = screen.getByRole('dialog', { name: 'Controls', hidden: true });
    Object.defineProperty(dialog, 'scrollTop', { configurable: true, value: 40 });
    const heading = screen.getByRole('heading', { name: 'Controls' });
    await fireEvent.touchStart(heading, { touches: [{ clientY: 100 }] });
    await fireEvent.touchEnd(heading, { changedTouches: [{ clientY: 220 }] });
    expect(view.emitted()['update:mobileOpen']).toBeUndefined();

    // When scrollTop === 0 and starting on non-interactive header, swipe down > 60px dismisses
    Object.defineProperty(dialog, 'scrollTop', { configurable: true, value: 0 });
    await fireEvent.touchStart(heading, { touches: [{ clientY: 100 }] });
    await fireEvent.touchEnd(heading, { changedTouches: [{ clientY: 220 }] });
    expect(view.emitted()['update:mobileOpen']).toEqual([[false]]);
  });

  it('uses clean vertical space-y-4 spacing without divide-y on desktop and mobile slot containers', () => {
    stubMatchMedia(true);
    const desktopView = render(InspectorPanel, {
      props: { title: 'Controls' },
      slots: { default: '<p>Quality section</p>' },
    });

    const desktopSlotWrap = screen.getByText('Quality section').parentElement;
    expect(desktopSlotWrap?.className).toContain('space-y-4');
    expect(desktopSlotWrap?.className).not.toContain('divide-y');
    expect(screen.getByRole('heading', { name: 'Controls' }).className).not.toContain(
      'tracking-wider',
    );
    desktopView.unmount();

    stubMatchMedia(false);
    render(InspectorPanel, {
      props: { title: 'Controls', mobileOpen: true },
      slots: { default: '<p>Mobile quality section</p>' },
    });

    const mobileSlotWrap = screen.getByText('Mobile quality section').parentElement;
    expect(mobileSlotWrap?.className).toContain('space-y-4');
    expect(mobileSlotWrap?.className).not.toContain('divide-y');
  });
});
