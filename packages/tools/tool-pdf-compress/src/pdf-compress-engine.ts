import { detectDeviceProfile, toExactArrayBuffer, type DeviceProfile } from '@suite/core';
import type { ImageCodecRunner } from '@suite/engine-image';
import type { PdfLibModule } from '@suite/engine-pdf';
import {
  buildTargetCompressionLadder,
  computeCompressionTelemetry,
  computeDownsampledImageDimensions,
  getTargetSizeBytes,
  makeUniquePdfZipNames,
  type CompressionSettings,
  type CompressionTelemetry,
  type ImagePassConfig,
} from './pdf-compress-utils.ts';
import { PdfCompressError } from './qpdf-adapter.ts';

export interface PdfCompressionInspection {
  readonly pageCount: number;
  readonly embeddedImageCount: number;
  readonly hasSignatures: boolean;
  readonly signatureCount: number;
  readonly signatureFieldNames: readonly string[];
  readonly hasMetadata: boolean;
}

export interface EmbeddedImageInput {
  readonly kind: 'jpeg' | 'rgba';
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly jpegQuality: number;
  readonly grayscale: boolean;
  readonly device: DeviceProfile;
}

export interface ReencodedEmbeddedImage {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly grayscaleApplied?: boolean;
}

export type EmbeddedImageReencoder = (
  input: EmbeddedImageInput,
) => Promise<ReencodedEmbeddedImage | null>;

export type PdfStructuralCompactor = (
  bytes: Uint8Array,
  options?: { readonly signal?: AbortSignal },
) => Promise<Uint8Array>;

export interface CompressPdfOptions {
  readonly compactPdf: PdfStructuralCompactor;
  readonly reencodeImage?: EmbeddedImageReencoder;
  readonly device?: DeviceProfile;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: number) => void;
}

export interface CompressPdfResult {
  readonly outputBytes: Uint8Array;
  readonly telemetry: CompressionTelemetry;
  readonly imagesOptimized: number;
  readonly imagesInspected: number;
  readonly passesRun: number;
  readonly finalPass: ImagePassConfig | null;
}

export interface BatchZipEntry {
  readonly name: string;
  readonly bytes: Uint8Array;
}

function hasPdfSignature(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PdfCompressError('CANCELLED', 'PDF compression cancelled.');
  }
}

function classifyPdfLoadError(error: unknown): PdfCompressError {
  if (error instanceof PdfCompressError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/encrypt|password/i.test(message)) {
    return new PdfCompressError(
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Unlock it before compressing.',
    );
  }
  return new PdfCompressError(
    'INVALID_PDF',
    'This file could not be read as a valid PDF document.',
  );
}

function toGrayscaleRgbaInPlace(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    rgba[i] = y;
    rgba[i + 1] = y;
    rgba[i + 2] = y;
  }
}

async function inflateFlateStream(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') {
    return null;
  }
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const stream = new DecompressionStream(format);
      const writer = stream.writable.getWriter();
      const writePromise = writer.write(toExactArrayBuffer(compressed)).then(() => writer.close());
      const reader = stream.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;

      let readResult = await reader.read();
      while (!readResult.done) {
        chunks.push(readResult.value);
        total += readResult.value.byteLength;
        readResult = await reader.read();
      }
      await writePromise;

      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return merged;
    } catch {
      // Try fallback format
    }
  }
  return null;
}

function unpackRawPixelsToRgba(
  raw: Uint8Array,
  width: number,
  height: number,
  channels: 1 | 3,
): Uint8ClampedArray | null {
  const pixelCount = width * height;
  const expectedBytes = pixelCount * channels;
  if (raw.byteLength < expectedBytes) {
    return null;
  }

  const rgba = new Uint8ClampedArray(pixelCount * 4);
  if (channels === 3) {
    for (let p = 0; p < pixelCount; p += 1) {
      const src = p * 3;
      const dst = p * 4;
      rgba[dst] = raw[src] ?? 0;
      rgba[dst + 1] = raw[src + 1] ?? 0;
      rgba[dst + 2] = raw[src + 2] ?? 0;
      rgba[dst + 3] = 255;
    }
  } else {
    for (let p = 0; p < pixelCount; p += 1) {
      const gray = raw[p] ?? 0;
      const dst = p * 4;
      rgba[dst] = gray;
      rgba[dst + 1] = gray;
      rgba[dst + 2] = gray;
      rgba[dst + 3] = 255;
    }
  }
  return rgba;
}

async function resizeRgbaViaCanvas(
  rgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number,
  device: DeviceProfile,
): Promise<{
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
} | null> {
  if (typeof document === 'undefined') {
    return null;
  }
  const { clampCanvasDimensions, releaseCanvas } = await import('@suite/engine-image');
  const clampedTarget = clampCanvasDimensions(targetWidth, targetHeight, {
    isMobile: device.isMobile,
    isIosSafari: device.isIosSafari,
  });

  if (clampedTarget.width === srcWidth && clampedTarget.height === srcHeight) {
    return { rgba, width: srcWidth, height: srcHeight };
  }

  const srcCanvas = document.createElement('canvas');
  const dstCanvas = document.createElement('canvas');
  try {
    srcCanvas.width = srcWidth;
    srcCanvas.height = srcHeight;
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) return null;
    const copy = new Uint8ClampedArray(rgba.byteLength);
    copy.set(rgba);
    srcCtx.putImageData(new ImageData(copy, srcWidth, srcHeight), 0, 0);

    dstCanvas.width = clampedTarget.width;
    dstCanvas.height = clampedTarget.height;
    const dstCtx = dstCanvas.getContext('2d');
    if (!dstCtx) return null;
    dstCtx.imageSmoothingEnabled = true;
    dstCtx.imageSmoothingQuality = 'high';
    dstCtx.drawImage(srcCanvas, 0, 0, clampedTarget.width, clampedTarget.height);
    const resized = dstCtx.getImageData(0, 0, clampedTarget.width, clampedTarget.height);
    return {
      rgba: resized.data,
      width: clampedTarget.width,
      height: clampedTarget.height,
    };
  } finally {
    releaseCanvas(srcCanvas);
    releaseCanvas(dstCanvas);
  }
}

async function createDefaultBrowserReencoder(): Promise<{
  readonly reencode: EmbeddedImageReencoder;
  readonly dispose: () => void;
}> {
  const { createImageCodecRunner, decodeImageToRgba } = await import('@suite/engine-image');
  const runner: ImageCodecRunner = createImageCodecRunner();

  const reencode: EmbeddedImageReencoder = async (input) => {
    let rgba: Uint8ClampedArray;
    let outW: number;
    let outH: number;

    if (input.kind === 'jpeg') {
      const blob = new Blob([toExactArrayBuffer(input.bytes)], { type: 'image/jpeg' });
      const decoded = await decodeImageToRgba(blob, {
        maxWidth: input.targetWidth,
        maxHeight: input.targetHeight,
        device: input.device,
        autoClampMobile: true,
      });
      rgba = decoded.rgba;
      outW = decoded.width;
      outH = decoded.height;
    } else {
      const clamped = new Uint8ClampedArray(input.bytes.byteLength);
      clamped.set(input.bytes);
      const resized = await resizeRgbaViaCanvas(
        clamped,
        input.width,
        input.height,
        input.targetWidth,
        input.targetHeight,
        input.device,
      );
      if (!resized) return null;
      rgba = resized.rgba;
      outW = resized.width;
      outH = resized.height;
    }

    if (input.grayscale) {
      toGrayscaleRgbaInPlace(rgba);
    }

    const encoded = await runner.encode({
      rgba,
      width: outW,
      height: outH,
      format: 'jpeg',
      quality: input.jpegQuality,
      allowNativeFallback: true,
    });

    return {
      bytes: encoded.bytes,
      width: encoded.width,
      height: encoded.height,
      grayscaleApplied: input.grayscale,
    };
  };

  return {
    reencode,
    dispose: () => runner.dispose(),
  };
}

type PdfContextLike = Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>['context'];
type PdfLookupInput = Parameters<PdfContextLike['lookup']>[0];

function resolveColorSpaceChannels(
  pdfLib: PdfLibModule,
  context: PdfContextLike,
  rawColorSpace: PdfLookupInput,
): 1 | 3 | null {
  const { PDFArray, PDFName, PDFNumber, PDFRawStream } = pdfLib;
  const resolved = context.lookup(rawColorSpace);
  if (resolved === PDFName.of('DeviceRGB')) return 3;
  if (resolved === PDFName.of('DeviceGray')) return 1;

  if (resolved instanceof PDFArray && resolved.size() >= 2) {
    const family = context.lookup(resolved.get(0));
    if (family === PDFName.of('ICCBased')) {
      const profile = context.lookup(resolved.get(1));
      if (profile instanceof PDFRawStream) {
        const nVal = profile.dict.lookup(PDFName.of('N'));
        if (nVal instanceof PDFNumber) {
          const n = nVal.asNumber();
          if (n === 3 || n === 1) return n;
        }
      }
    }
  }
  return null;
}

function resolveImageFilter(
  pdfLib: PdfLibModule,
  context: PdfContextLike,
  rawFilter: PdfLookupInput,
): 'none' | 'dct' | 'flate' | 'unsupported' {
  const { PDFArray, PDFName } = pdfLib;
  if (!rawFilter) return 'none';
  const resolved = context.lookup(rawFilter);
  if (resolved === PDFName.of('DCTDecode')) return 'dct';
  if (resolved === PDFName.of('FlateDecode')) return 'flate';
  if (resolved instanceof PDFArray) {
    if (resolved.size() === 0) return 'none';
    if (resolved.size() === 1) {
      const single = context.lookup(resolved.get(0));
      if (single === PDFName.of('DCTDecode')) return 'dct';
      if (single === PDFName.of('FlateDecode')) return 'flate';
    }
    return 'unsupported';
  }
  return 'unsupported';
}

function hasNonIdentityDecodeArray(
  pdfLib: PdfLibModule,
  context: PdfContextLike,
  rawDecode: PdfLookupInput,
  channels: 1 | 3,
): boolean {
  if (!rawDecode) return false;
  const { PDFArray, PDFNumber } = pdfLib;
  const resolved = context.lookup(rawDecode);
  if (!(resolved instanceof PDFArray)) return true;
  if (resolved.size() !== channels * 2) return true;
  for (let c = 0; c < channels; c += 1) {
    const dMin = context.lookup(resolved.get(c * 2));
    const dMax = context.lookup(resolved.get(c * 2 + 1));
    if (!(dMin instanceof PDFNumber) || !(dMax instanceof PDFNumber)) return true;
    if (dMin.asNumber() !== 0 || dMax.asNumber() !== 1) return true;
  }
  return false;
}

function hasUnsupportedPredictor(
  pdfLib: PdfLibModule,
  context: PdfContextLike,
  rawParms: PdfLookupInput,
): boolean {
  if (!rawParms) return false;
  const { PDFArray, PDFDict, PDFName, PDFNumber } = pdfLib;
  const resolved = context.lookup(rawParms);
  const checkDict = (dict: unknown): boolean => {
    if (!(dict instanceof PDFDict)) return false;
    const predictor = dict.lookup(PDFName.of('Predictor'));
    return predictor instanceof PDFNumber && predictor.asNumber() > 1;
  };
  if (resolved instanceof PDFDict) return checkDict(resolved);
  if (resolved instanceof PDFArray) {
    for (let i = 0; i < resolved.size(); i += 1) {
      if (checkDict(context.lookup(resolved.get(i)))) return true;
    }
  }
  return false;
}

function countEmbeddedImages(
  pdfLib: PdfLibModule,
  pdfDoc: Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>,
): number {
  const { PDFName, PDFRawStream } = pdfLib;
  const subtypeKey = PDFName.of('Subtype');
  const imageName = PDFName.of('Image');
  let count = 0;

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(subtypeKey) === imageName) {
      count += 1;
    }
  }
  return count;
}

function hasPdfMetadataPresent(
  pdfLib: PdfLibModule,
  pdfDoc: Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>,
): boolean {
  const { PDFName } = pdfLib;
  if (pdfDoc.catalog.has(PDFName.of('Metadata'))) {
    return true;
  }
  if (pdfDoc.context.trailerInfo.Info) {
    return true;
  }
  const fields = [
    pdfDoc.getTitle(),
    pdfDoc.getAuthor(),
    pdfDoc.getSubject(),
    pdfDoc.getCreator(),
    pdfDoc.getProducer(),
    pdfDoc.getKeywords(),
  ];
  return fields.some((value) => typeof value === 'string' && value.length > 0);
}

/**
 * Inspects a PDF file upfront to validate structure, reject encrypted PDFs cleanly,
 * count pages & embedded images, and detect `/Sig` digital signatures.
 */
export async function inspectPdfForCompression(
  bytes: Uint8Array,
): Promise<PdfCompressionInspection> {
  if (!hasPdfSignature(bytes)) {
    throw new PdfCompressError(
      'INVALID_PDF',
      'This file does not appear to be a valid PDF document.',
    );
  }

  const { detectPdfSignatures, loadPdfLib } = await import('@suite/engine-pdf');
  const pdfLib = await loadPdfLib();

  let pdfDoc: Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>;
  try {
    pdfDoc = await pdfLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error: unknown) {
    throw classifyPdfLoadError(error);
  }

  const signatures = await detectPdfSignatures(pdfDoc);
  return {
    pageCount: pdfDoc.getPageCount(),
    embeddedImageCount: countEmbeddedImages(pdfLib, pdfDoc),
    hasSignatures: signatures.hasSignatures,
    signatureCount: signatures.signatureCount,
    signatureFieldNames: signatures.fieldNames,
    hasMetadata: hasPdfMetadataPresent(pdfLib, pdfDoc),
  };
}

async function optimizeEmbeddedImagesInPdf(
  pdfLib: PdfLibModule,
  pdfDoc: Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>,
  pass: ImagePassConfig,
  reencode: EmbeddedImageReencoder,
  device: DeviceProfile,
  signal?: AbortSignal,
): Promise<{ readonly optimized: number; readonly inspected: number }> {
  const { PDFBool, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef } = pdfLib;

  const subtypeKey = PDFName.of('Subtype');
  const imageName = PDFName.of('Image');
  const widthKey = PDFName.of('Width');
  const heightKey = PDFName.of('Height');
  const filterKey = PDFName.of('Filter');
  const colorSpaceKey = PDFName.of('ColorSpace');
  const bpcKey = PDFName.of('BitsPerComponent');
  const imageMaskKey = PDFName.of('ImageMask');
  const maskKey = PDFName.of('Mask');
  const smaskKey = PDFName.of('SMask');
  const decodeKey = PDFName.of('Decode');
  const decodeParmsKey = PDFName.of('DecodeParms');

  // Map indirect image refs to the largest page size where they appear
  const pageDimsByRef = new Map<string, { readonly width: number; readonly height: number }>();
  let fallbackPageW = 612;
  let fallbackPageH = 792;

  for (const page of pdfDoc.getPages()) {
    const { width, height } = page.getSize();
    if (width * height > fallbackPageW * fallbackPageH) {
      fallbackPageW = width;
      fallbackPageH = height;
    }
    const resources = page.node.Resources();
    const xObjectDict = resources?.lookup(PDFName.of('XObject'));
    if (xObjectDict instanceof PDFDict) {
      for (const [, val] of xObjectDict.entries()) {
        if (val instanceof PDFRef) {
          const tag = val.toString();
          const prev = pageDimsByRef.get(tag);
          if (!prev || width * height > prev.width * prev.height) {
            pageDimsByRef.set(tag, { width, height });
          }
        }
      }
    }
  }

  let optimized = 0;
  let inspected = 0;

  const candidates = pdfDoc.context
    .enumerateIndirectObjects()
    .filter(
      (entry): entry is [typeof PDFRef.prototype, typeof PDFRawStream.prototype] =>
        entry[1] instanceof PDFRawStream && entry[1].dict.get(subtypeKey) === imageName,
    );

  for (const [ref, stream] of candidates) {
    throwIfAborted(signal);
    inspected += 1;

    const dict = stream.dict;
    const imageMask = dict.lookup(imageMaskKey);
    if (imageMask instanceof PDFBool && imageMask.asBoolean()) continue;
    if (dict.has(maskKey) || dict.has(smaskKey)) continue;

    const wObj = dict.lookup(widthKey);
    const hObj = dict.lookup(heightKey);
    if (!(wObj instanceof PDFNumber) || !(hObj instanceof PDFNumber)) continue;

    const naturalWidth = Math.round(wObj.asNumber());
    const naturalHeight = Math.round(hObj.asNumber());
    if (naturalWidth <= 16 || naturalHeight <= 16) continue;

    const filter = resolveImageFilter(pdfLib, pdfDoc.context, dict.get(filterKey));
    if (filter === 'unsupported') continue;

    const pageDims = pageDimsByRef.get(ref.toString()) ?? {
      width: fallbackPageW,
      height: fallbackPageH,
    };
    const target = computeDownsampledImageDimensions(
      naturalWidth,
      naturalHeight,
      pageDims.width,
      pageDims.height,
      pass.dpi,
    );

    const channels = resolveColorSpaceChannels(pdfLib, pdfDoc.context, dict.get(colorSpaceKey));
    if (!channels) continue;
    if (hasNonIdentityDecodeArray(pdfLib, pdfDoc.context, dict.get(decodeKey), channels)) continue;

    let reencoded: ReencodedEmbeddedImage | null = null;
    try {
      if (filter === 'dct') {
        reencoded = await reencode({
          kind: 'jpeg',
          bytes: stream.contents,
          width: naturalWidth,
          height: naturalHeight,
          targetWidth: target.width,
          targetHeight: target.height,
          jpegQuality: pass.jpegQuality,
          grayscale: pass.grayscale,
          device,
        });
      } else {
        const bpcObj = dict.lookup(bpcKey);
        const bpc = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;
        if (bpc !== 8) continue;
        if (hasUnsupportedPredictor(pdfLib, pdfDoc.context, dict.get(decodeParmsKey))) continue;

        const rawPixels =
          filter === 'flate' ? await inflateFlateStream(stream.contents) : stream.contents;
        if (!rawPixels) continue;

        const rgba = unpackRawPixelsToRgba(rawPixels, naturalWidth, naturalHeight, channels);
        if (!rgba) continue;

        reencoded = await reencode({
          kind: 'rgba',
          bytes: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
          width: naturalWidth,
          height: naturalHeight,
          targetWidth: target.width,
          targetHeight: target.height,
          jpegQuality: pass.jpegQuality,
          grayscale: pass.grayscale,
          device,
        });
      }
    } catch {
      // Skip any exotic or malformed image stream rather than failing the whole PDF
      continue;
    }

    if (!reencoded || reencoded.bytes.byteLength === 0) continue;

    // Strictly smaller guard per embedded image
    if (reencoded.bytes.byteLength >= stream.contents.byteLength) continue;

    const replacementDict = pdfDoc.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: reencoded.width,
      Height: reencoded.height,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      Length: reencoded.bytes.byteLength,
    });
    const replacementStream = PDFRawStream.of(replacementDict, reencoded.bytes);
    pdfDoc.context.assign(ref, replacementStream);
    optimized += 1;
  }

  return { optimized, inspected };
}

/**
 * Compresses a single PDF locally using Lossless Structural compaction (`qpdf-wasm`),
 * optional embedded-image downsampling (Balanced / Smallest) while preserving selectable
 * vector text, optional Info/XMP metadata stripping, and target-size preset adaptation.
 */
export async function compressPdfDocument(
  inputBytes: Uint8Array,
  settings: CompressionSettings,
  options: CompressPdfOptions,
): Promise<CompressPdfResult> {
  throwIfAborted(options.signal);
  if (!hasPdfSignature(inputBytes)) {
    throw new PdfCompressError(
      'INVALID_PDF',
      'This file does not appear to be a valid PDF document.',
    );
  }

  const device = options.device ?? detectDeviceProfile();
  const targetBytes = getTargetSizeBytes(settings.targetPreset);

  const { loadPdfLib, stripPdfMetadata } = await import('@suite/engine-pdf');
  const pdfLib = await loadPdfLib();

  // Validate readability and reject encrypted PDFs before invoking QPDF WASM
  let initialDoc: Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>;
  try {
    initialDoc = await pdfLib.PDFDocument.load(inputBytes, { updateMetadata: false });
  } catch (error: unknown) {
    throw classifyPdfLoadError(error);
  }

  const hasInitialMetadata = hasPdfMetadataPresent(pdfLib, initialDoc);
  options.onProgress?.(10);

  if (settings.mode === 'lossless') {
    let preCompactBytes = inputBytes;
    if (settings.stripMetadata) {
      stripPdfMetadata(initialDoc, pdfLib.PDFName);
      preCompactBytes = await initialDoc.save({ useObjectStreams: true });
    }
    throwIfAborted(options.signal);
    options.onProgress?.(45);

    const compacted = await options.compactPdf(preCompactBytes, { signal: options.signal });
    options.onProgress?.(100);

    const mustUseStripped = settings.stripMetadata && hasInitialMetadata;
    const bestCleanCandidate =
      mustUseStripped && preCompactBytes.byteLength < compacted.byteLength
        ? preCompactBytes
        : compacted;

    const telemetry = computeCompressionTelemetry(
      inputBytes.byteLength,
      bestCleanCandidate.byteLength,
      {
        targetBytes,
        mustUseCandidate: mustUseStripped,
      },
    );

    return {
      outputBytes: telemetry.keptOriginal ? inputBytes : bestCleanCandidate,
      telemetry,
      imagesOptimized: 0,
      imagesInspected: 0,
      passesRun: 1,
      finalPass: null,
    };
  }

  // Balanced / Smallest mode: embedded image downsampling + structural compaction
  const ladder = buildTargetCompressionLadder(settings);
  const reencoderBox: {
    current: {
      readonly reencode: EmbeddedImageReencoder;
      readonly dispose: () => void;
    } | null;
  } = { current: null };

  // Lazily load `@suite/engine-image` only when an embedded raster image is actually present
  const reencodeFn: EmbeddedImageReencoder = async (imageInput) => {
    if (options.reencodeImage) {
      return options.reencodeImage(imageInput);
    }
    reencoderBox.current ??= await createDefaultBrowserReencoder();
    return reencoderBox.current.reencode(imageInput);
  };

  let bestBytes: Uint8Array | null = null;
  let bestOptimized = 0;
  let bestInspected = 0;
  let bestPass: ImagePassConfig | null = null;
  let passesRun = 0;

  try {
    for (let i = 0; i < ladder.length; i += 1) {
      throwIfAborted(options.signal);
      const pass = ladder[i];
      if (!pass) continue;
      passesRun += 1;

      const passDoc =
        i === 0 ? initialDoc : await pdfLib.PDFDocument.load(inputBytes, { updateMetadata: false });

      const { optimized, inspected } = await optimizeEmbeddedImagesInPdf(
        pdfLib,
        passDoc,
        pass,
        reencodeFn,
        device,
        options.signal,
      );

      if (settings.stripMetadata) {
        stripPdfMetadata(passDoc, pdfLib.PDFName);
      }

      const intermediate = await passDoc.save({ useObjectStreams: true });
      throwIfAborted(options.signal);

      const compacted = await options.compactPdf(intermediate, { signal: options.signal });
      const progressPct = Math.min(98, Math.round(((i + 1) / ladder.length) * 90) + 8);
      options.onProgress?.(progressPct);

      if (!bestBytes || compacted.byteLength < bestBytes.byteLength) {
        bestBytes = compacted;
        bestOptimized = optimized;
        bestInspected = inspected;
        bestPass = pass;
      }

      // Stop early once we hit the requested target size, or if there are no embedded images to downsample further
      if ((targetBytes !== null && compacted.byteLength <= targetBytes) || inspected === 0) {
        break;
      }
    }
  } finally {
    reencoderBox.current?.dispose();
  }

  const mustUseStripped = settings.stripMetadata && hasInitialMetadata;
  let candidate = bestBytes ?? inputBytes;

  if (mustUseStripped && candidate.byteLength >= inputBytes.byteLength) {
    // Never fall back to raw inputBytes when stripMetadata is enabled and input carried Info/XMP.
    const cleanDoc = await pdfLib.PDFDocument.load(inputBytes, { updateMetadata: false });
    stripPdfMetadata(cleanDoc, pdfLib.PDFName);
    const strippedOnly = await cleanDoc.save({ useObjectStreams: true });
    if (strippedOnly.byteLength < candidate.byteLength) {
      candidate = strippedOnly;
      bestOptimized = 0;
    }
  }

  options.onProgress?.(100);

  const telemetry = computeCompressionTelemetry(inputBytes.byteLength, candidate.byteLength, {
    targetBytes,
    mustUseCandidate: mustUseStripped,
  });

  return {
    outputBytes: telemetry.keptOriginal ? inputBytes : candidate,
    telemetry,
    imagesOptimized: telemetry.keptOriginal ? 0 : bestOptimized,
    imagesInspected: bestInspected,
    passesRun,
    finalPass: bestPass,
  };
}

/**
 * Renders page 1 of a PDF to a local preview Blob using an ephemeral `pdfjs-dist` worker
 * with mobile canvas clamping (<= 16 MP) and immediate canvas zeroing.
 */
export async function renderPdfFirstPagePreview(
  bytes: Uint8Array,
  options: { readonly isMobile?: boolean; readonly signal?: AbortSignal } = {},
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  throwIfAborted(options.signal);

  const { computePdfRasterScale, createEphemeralPdfSession } = await import('@suite/engine-pdf');
  const session = await createEphemeralPdfSession(options.signal);

  const canvas = document.createElement('canvas');
  try {
    const doc = await session.openDocument(bytes).promise;
    if (options.signal?.aborted || doc.numPages < 1) {
      return null;
    }

    const page = await doc.getPage(1);
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = computePdfRasterScale(
        baseViewport.width,
        baseViewport.height,
        options.isMobile ?? false,
        120,
      );
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      if (options.signal?.aborted) return null;

      return await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.88);
      });
    } finally {
      page.cleanup();
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    await session.destroy();
  }
}

/**
 * Packages multiple compressed PDFs into a single local `.zip` archive via `client-zip`.
 */
export async function buildCompressedBatchZip(entries: readonly BatchZipEntry[]): Promise<Blob> {
  const { downloadZip } = await import('client-zip');
  const uniqueNames = makeUniquePdfZipNames(entries.map((entry) => entry.name));
  const files = entries.map((entry, idx) => ({
    name: uniqueNames[idx] ?? entry.name,
    input: toExactArrayBuffer(entry.bytes),
  }));
  return downloadZip(files).blob();
}
