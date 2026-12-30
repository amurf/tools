import { describe, expect, it } from 'vite-plus/test';
import {
  GIF_MAX_WIDTH_PX,
  buildEvenlySpacedTimestamps,
  buildFrameFilename,
  buildFrameSchedule,
  buildFramesZipFilename,
  buildGifOutputFilename,
  computeGifOutputDimensions,
  formatTimestamp,
} from './gif-schedule.ts';

describe('buildFrameSchedule', () => {
  it('computes exact timestamps, frame count, and centisecond-aligned delay at 1x speed', () => {
    const schedule = buildFrameSchedule({
      trimStart: 1.0,
      trimEnd: 3.0,
      fps: 10,
      speed: 1,
    });

    expect(schedule.clipDurationSeconds).toBeCloseTo(2.0, 5);
    expect(schedule.outputDurationSeconds).toBeCloseTo(2.0, 5);
    expect(schedule.frameCount).toBe(20);
    expect(schedule.delayMs).toBe(100);
    expect(schedule.timestamps).toHaveLength(20);
    expect(schedule.timestamps[0]).toBeCloseTo(1.0, 5);
    expect(schedule.timestamps[1]).toBeCloseTo(1.1, 5);
    expect(schedule.timestamps[19]).toBeCloseTo(2.9, 5);
  });

  it('halves frame count and doubles source step at 2x playback speed', () => {
    const schedule = buildFrameSchedule({
      trimStart: 0.5,
      trimEnd: 2.5,
      fps: 10,
      speed: 2,
    });

    expect(schedule.clipDurationSeconds).toBeCloseTo(2.0, 5);
    expect(schedule.outputDurationSeconds).toBeCloseTo(1.0, 5);
    expect(schedule.frameCount).toBe(10);
    expect(schedule.delayMs).toBe(100);
    expect(schedule.timestamps[0]).toBeCloseTo(0.5, 5);
    expect(schedule.timestamps[1]).toBeCloseTo(0.7, 5);
    expect(schedule.timestamps[9]).toBeCloseTo(2.3, 5);
  });

  it('doubles frame count and halves source step at 0.5x slow-motion speed', () => {
    const schedule = buildFrameSchedule({
      trimStart: 0,
      trimEnd: 1.0,
      fps: 10,
      speed: 0.5,
    });

    expect(schedule.outputDurationSeconds).toBeCloseTo(2.0, 5);
    expect(schedule.frameCount).toBe(20);
    expect(schedule.delayMs).toBe(100);
    expect(schedule.timestamps[0]).toBeCloseTo(0, 5);
    expect(schedule.timestamps[1]).toBeCloseTo(0.05, 5);
    expect(schedule.timestamps[19]).toBeCloseTo(0.95, 5);
  });

  it('computes accurate centisecond GIF delays across supported FPS options', () => {
    expect(buildFrameSchedule({ trimStart: 0, trimEnd: 1, fps: 5, speed: 1 }).delayMs).toBe(200);
    expect(buildFrameSchedule({ trimStart: 0, trimEnd: 1, fps: 8, speed: 1 }).delayMs).toBe(130);
    expect(buildFrameSchedule({ trimStart: 0, trimEnd: 1, fps: 10, speed: 1 }).delayMs).toBe(100);
    expect(buildFrameSchedule({ trimStart: 0, trimEnd: 1, fps: 12, speed: 1 }).delayMs).toBe(80);
    expect(buildFrameSchedule({ trimStart: 0, trimEnd: 1, fps: 15, speed: 1 }).delayMs).toBe(70);
  });

  it('clamps inverted or zero-length trim ranges to a single valid frame', () => {
    const schedule = buildFrameSchedule({
      trimStart: 4.2,
      trimEnd: 2.0,
      fps: 10,
      speed: 1,
    });

    expect(schedule.frameCount).toBe(1);
    expect(schedule.timestamps).toEqual([4.2]);
  });
});

describe('buildEvenlySpacedTimestamps', () => {
  it('returns inclusive evenly spaced timestamps across the trim range', () => {
    const points = buildEvenlySpacedTimestamps(1.0, 5.0, 5);
    expect(points).toEqual([1, 2, 3, 4, 5]);
  });

  it('handles count <= 1 or zero-width ranges safely', () => {
    expect(buildEvenlySpacedTimestamps(2.5, 4.0, 1)).toEqual([2.5]);
    expect(buildEvenlySpacedTimestamps(3.0, 3.0, 4)).toEqual([3.0]);
  });
});

describe('computeGifOutputDimensions', () => {
  it('locks aspect ratio and clamps output width to <= 800 px without upscaling', () => {
    expect(GIF_MAX_WIDTH_PX).toBe(800);
    expect(computeGifOutputDimensions(1920, 1080, 480)).toEqual({ width: 480, height: 270 });
    expect(computeGifOutputDimensions(1920, 1080, 1200)).toEqual({ width: 800, height: 450 });
    expect(computeGifOutputDimensions(320, 240, 640)).toEqual({ width: 320, height: 240 });
    expect(computeGifOutputDimensions(1080, 1920, 480)).toEqual({ width: 480, height: 853 });
  });
});

describe('output filenames and timestamp formatting', () => {
  it('builds clean sanitized output filenames', () => {
    expect(buildGifOutputFilename('Screen Recording 2026.mov')).toBe('Screen-Recording-2026.gif');
    expect(buildFrameFilename('clip.mp4', 1.25, 'png')).toBe('clip-frame-1.25s.png');
    expect(buildFrameFilename('clip.mp4', 0.5, 'jpeg')).toBe('clip-frame-0.50s.jpg');
    expect(buildFramesZipFilename('demo.webm')).toBe('demo-frames.zip');
  });

  it('formats short and multi-minute timestamps cleanly', () => {
    expect(formatTimestamp(0)).toBe('0.00s');
    expect(formatTimestamp(3.456)).toBe('3.46s');
    expect(formatTimestamp(65.2)).toBe('1:05.2');
  });
});
