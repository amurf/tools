import { describe, expect, it } from 'vite-plus/test';
import {
  MIN_VIDEO_BITRATE_BPS,
  buildOutputFileName,
  clampTrimRange,
  computeBitratePlan,
  computeTargetDimensions,
  formatSavingsDelta,
  formatTimecode,
} from './video-math.ts';

describe('video-math', () => {
  describe('computeTargetDimensions', () => {
    it('keeps original landscape dimensions when already even', () => {
      expect(computeTargetDimensions(1920, 1080, 'original')).toEqual({
        width: 1920,
        height: 1080,
        wasResized: false,
      });
    });

    it('forces even pixel dimensions on odd source sizes for H.264 compliance', () => {
      expect(computeTargetDimensions(1919, 1079, 'original')).toEqual({
        width: 1918,
        height: 1078,
        wasResized: true,
      });
    });

    it('downscales 4K landscape to 1080p, 720p, and 480p with aspect lock and even dims', () => {
      expect(computeTargetDimensions(3840, 2160, '1080p')).toEqual({
        width: 1920,
        height: 1080,
        wasResized: true,
      });
      expect(computeTargetDimensions(3840, 2160, '720p')).toEqual({
        width: 1280,
        height: 720,
        wasResized: true,
      });
      const r480 = computeTargetDimensions(3840, 2160, '480p');
      expect(r480.width % 2).toBe(0);
      expect(r480.height % 2).toBe(0);
      expect(r480.height).toBe(480);
      expect(r480.width).toBe(854);
      expect(r480.wasResized).toBe(true);
    });

    it('handles portrait phone videos (e.g. 1080x1920) without rotating or squashing', () => {
      const r720 = computeTargetDimensions(1080, 1920, '720p');
      expect(r720).toEqual({
        width: 720,
        height: 1280,
        wasResized: true,
      });
      const r480 = computeTargetDimensions(1080, 1920, '480p');
      expect(r480.width).toBe(480);
      expect(r480.height).toBe(854);
      expect(r480.width % 2).toBe(0);
      expect(r480.height % 2).toBe(0);
    });

    it('never upscales videos smaller than the selected resolution preset', () => {
      expect(computeTargetDimensions(640, 360, '1080p')).toEqual({
        width: 640,
        height: 360,
        wasResized: false,
      });
    });
  });

  describe('computeBitratePlan', () => {
    it('budgets Discord/Chat 8 MB preset safely below 8 MB accounting for container overhead and audio', () => {
      const plan = computeBitratePlan({
        preset: 'discord',
        durationSeconds: 30,
        width: 1280,
        height: 720,
        hasAudio: true,
        muteAudio: false,
      });

      expect(plan.targetBytes).toBe(8 * 1024 * 1024);
      expect(plan.audioIncluded).toBe(true);
      expect(plan.audioBitrateBps).toBe(128_000);
      expect(plan.videoBitrateBps).toBeGreaterThan(1_600_000);
      expect(plan.videoBitrateBps).toBeLessThan(2_200_000);
      expect(plan.estimatedBytes).toBeLessThan(8 * 1024 * 1024);
      expect(plan.hitMinimumFloor).toBe(false);
    });

    it('reclaims audio bitrate for video when clip is muted', () => {
      const withAudio = computeBitratePlan({
        preset: 'discord',
        durationSeconds: 30,
        width: 1280,
        height: 720,
        hasAudio: true,
        muteAudio: false,
      });
      const muted = computeBitratePlan({
        preset: 'discord',
        durationSeconds: 30,
        width: 1280,
        height: 720,
        hasAudio: true,
        muteAudio: true,
      });

      expect(muted.audioIncluded).toBe(false);
      expect(muted.audioBitrateBps).toBe(0);
      expect(muted.videoBitrateBps).toBe(withAudio.videoBitrateBps + withAudio.audioBitrateBps);
    });

    it('steps down audio bitrate on tight budgets and clamps video to minimum floor on very long clips', () => {
      const longClip = computeBitratePlan({
        preset: 'discord',
        durationSeconds: 600,
        width: 1280,
        height: 720,
        hasAudio: true,
        muteAudio: false,
      });

      expect(longClip.audioBitrateBps).toBeLessThanOrEqual(64_000);
      expect(longClip.videoBitrateBps).toBe(MIN_VIDEO_BITRATE_BPS);
      expect(longClip.hitMinimumFloor).toBe(true);
    });

    it('supports Email 25 MB preset and custom MB targets', () => {
      const email = computeBitratePlan({
        preset: 'email',
        durationSeconds: 60,
        width: 1920,
        height: 1080,
        hasAudio: true,
        muteAudio: false,
      });
      expect(email.targetBytes).toBe(25 * 1024 * 1024);
      expect(email.estimatedBytes).toBeLessThan(25 * 1024 * 1024);

      const custom = computeBitratePlan({
        preset: 'custom',
        durationSeconds: 20,
        width: 1280,
        height: 720,
        hasAudio: false,
        muteAudio: false,
        customTargetMb: 8,
      });
      expect(custom.targetBytes).toBe(8 * 1024 * 1024);
      expect(custom.audioIncluded).toBe(false);
      expect(custom.estimatedBytes).toBeLessThan(8 * 1024 * 1024);
    });

    it('scales Balanced bitrate proportionally to resolution', () => {
      const p480 = computeBitratePlan({
        preset: 'balanced',
        durationSeconds: 15,
        width: 854,
        height: 480,
        hasAudio: true,
        muteAudio: false,
      });
      const p1080 = computeBitratePlan({
        preset: 'balanced',
        durationSeconds: 15,
        width: 1920,
        height: 1080,
        hasAudio: true,
        muteAudio: false,
      });

      expect(p480.targetBytes).toBeNull();
      expect(p1080.videoBitrateBps).toBeGreaterThan(p480.videoBitrateBps * 2);
    });

    it('honors advanced custom video bitrate override when provided', () => {
      const plan = computeBitratePlan({
        preset: 'balanced',
        durationSeconds: 10,
        width: 1280,
        height: 720,
        hasAudio: true,
        muteAudio: false,
        customVideoBitrateKbps: 1800,
      });

      expect(plan.videoBitrateBps).toBe(1_800_000);
    });
  });

  describe('clampTrimRange', () => {
    it('clamps out-of-bounds start/end to [0, duration] with 0.1s precision', () => {
      expect(clampTrimRange(-2, 15, 10)).toEqual({ start: 0, end: 10 });
      expect(clampTrimRange(1.24, 5.66, 10)).toEqual({ start: 1.2, end: 5.7 });
    });

    it('enforces minimum 0.1s gap when start meets or exceeds end', () => {
      expect(clampTrimRange(5, 5, 10)).toEqual({ start: 4.9, end: 5 });
      expect(clampTrimRange(8, 3, 10)).toEqual({ start: 2.9, end: 3 });
      expect(clampTrimRange(0, 0, 10)).toEqual({ start: 0, end: 0.1 });
    });

    it('handles ultra-short clips safely', () => {
      expect(clampTrimRange(0, 0.05, 0.05)).toEqual({ start: 0, end: 0.05 });
    });
  });

  describe('formatting helpers', () => {
    it('formats timecodes cleanly', () => {
      expect(formatTimecode(0)).toBe('0:00.0');
      expect(formatTimecode(12.44)).toBe('0:12.4');
      expect(formatTimecode(65.1)).toBe('1:05.1');
      expect(formatTimecode(3661.5)).toBe('1:01:01.5');
    });

    it('builds safe clean MP4 output filenames', () => {
      expect(buildOutputFileName('IMG_4021.MOV', { isTrimmed: true })).toBe('IMG_4021-trimmed.mp4');
      expect(buildOutputFileName('screen recording.webm', { isTrimmed: false })).toBe(
        'screen recording-compressed.mp4',
      );
      expect(buildOutputFileName('   ', { isTrimmed: false })).toBe('video-compressed.mp4');
    });

    it('formats byte savings delta percentages', () => {
      expect(formatSavingsDelta(1000, 250)).toBe('-75.0%');
      expect(formatSavingsDelta(1000, 1100)).toBe('+10.0%');
      expect(formatSavingsDelta(0, 500)).toBe('0.0%');
    });
  });
});
