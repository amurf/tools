import type { SupportedAudioCodec, SupportedVideoCodec } from './webcodecs-support.ts';

export interface VideoInspectRequest {
  readonly kind: 'inspect';
  readonly file: File;
}

export interface VideoTranscodeRequest {
  readonly kind: 'transcode';
  readonly file: File;
  readonly startSec: number;
  readonly endSec: number;
  readonly width: number;
  readonly height: number;
  readonly videoBitrateBps: number;
  readonly audioBitrateBps: number;
  readonly muteAudio: boolean;
  readonly videoCodec: SupportedVideoCodec;
  readonly audioCodec: SupportedAudioCodec | null;
}

export type VideoWorkerRequest = VideoInspectRequest | VideoTranscodeRequest;

export interface VideoInspectResult {
  readonly kind: 'inspected';
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly videoCodec: string | null;
  readonly hasAudio: boolean;
  readonly audioCodec: string | null;
  readonly containerFormat: string;
  readonly metadataTagCount: number;
}

export interface VideoTranscodeWorkerResult {
  readonly kind: 'transcoded';
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly audioIncluded: boolean;
}

export type VideoWorkerResult = VideoInspectResult | VideoTranscodeWorkerResult;
