import { describe, expect, it } from 'vite-plus/test';
import { checkThirdPartyNotices, evaluatePackageLicense } from './check-licenses.mjs';

describe('license policy gate', () => {
  it('allows MIT, Apache-2.0, BSD, ISC, and MPL-2.0 runtime dependencies', () => {
    for (const lic of [
      'MIT',
      'Apache-2.0',
      'BSD-2-Clause',
      'BSD-3-Clause',
      'ISC',
      'MPL-2.0',
      '(MIT OR Apache-2.0)',
    ]) {
      expect(evaluatePackageLicense('example-pkg', lic, { isRuntime: true }).ok).toBe(true);
    }
  });

  it('allows OFL-1.1 exclusively for self-hosted font packages', () => {
    expect(
      evaluatePackageLicense('@fontsource-variable/geist', 'OFL-1.1', { isRuntime: true }).ok,
    ).toBe(true);
    expect(evaluatePackageLicense('some-code-lib', 'OFL-1.1', { isRuntime: true }).ok).toBe(false);
  });

  it('rejects GPL, LGPL, and AGPL dependencies in both runtime and dev scopes', () => {
    for (const lic of [
      'GPL-2.0-only',
      'GPL-3.0-or-later',
      'LGPL-2.1-only',
      'LGPL-3.0',
      'AGPL-3.0-only',
      '(MIT AND GPL-3.0-only)',
    ]) {
      expect(evaluatePackageLicense('copyleft-pkg', lic, { isRuntime: true }).ok).toBe(false);
      expect(evaluatePackageLicense('copyleft-pkg', lic, { isRuntime: false }).ok).toBe(false);
    }
  });

  it('detects missing packages, version drift, or missing heavy assets in THIRD_PARTY_NOTICES.md', () => {
    const sampleNotices = '| `vue` | `3.5.48` | MIT |\n| `u2netp.onnx` | /bg | Apache-2.0 |';
    expect(
      checkThirdPartyNotices(sampleNotices, [{ name: 'vue', version: '3.5.48' }], ['u2netp.onnx']),
    ).toEqual([]);

    const drift = checkThirdPartyNotices(
      sampleNotices,
      [
        { name: 'vue', version: '3.6.0' },
        { name: 'client-zip', version: '2.6.0' },
      ],
      ['u2netp.onnx', 'eng_fast.traineddata'],
    );
    expect(drift).toHaveLength(3);
    expect(drift[0]).toContain('3.6.0');
    expect(drift[1]).toContain('client-zip');
    expect(drift[2]).toContain('eng_fast.traineddata');
  });
});
