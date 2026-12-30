import { detectDeviceProfile, toExactArrayBuffer, type DeviceProfile } from '@tools/core';
import type { PdfLibModule } from '@tools/engine-pdf';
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

export type PdfCompressionInspection = {
  readonly pageCount: number;
  readonly embeddedImageCount: number;
  readonly hasSignatures: boolean;
  readonly signatureCount: number;
  readonly signatureFieldNames: readonly string[];
  readonly hasMetadata: boolean;
};
export type EmbeddedImageInput = {
  readonly kind: 'jpeg' | 'rgba';
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly jpegQuality: number;
  readonly grayscale: boolean;
  readonly device: DeviceProfile;
};
export type ReencodedEmbeddedImage = {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly grayscaleApplied?: boolean;
};
export type EmbeddedImageReencoder = (
  input: EmbeddedImageInput,
) => Promise<ReencodedEmbeddedImage | null>;
export type PdfStructuralCompactor = (
  bytes: Uint8Array,
  options?: { readonly signal?: AbortSignal },
) => Promise<Uint8Array>;
export type CompressPdfOptions = {
  readonly compactPdf: PdfStructuralCompactor;
  readonly reencodeImage?: EmbeddedImageReencoder;
  readonly device?: DeviceProfile;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: number) => void;
};
export type CompressPdfResult = {
  readonly outputBytes: Uint8Array;
  readonly telemetry: CompressionTelemetry;
  readonly imagesOptimized: number;
  readonly imagesInspected: number;
  readonly passesRun: number;
  readonly finalPass: ImagePassConfig | null;
};
export type BatchZipEntry = { readonly name: string; readonly bytes: Uint8Array };

type LoadedPdfDoc = Awaited<ReturnType<PdfLibModule['PDFDocument']['load']>>;
type PdfCtx = LoadedPdfDoc['context'];
type PdfLookup = Parameters<PdfCtx['lookup']>[0];

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const MAX_FLATE_BYTES = 256 * 1024 * 1024;
const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new PdfCompressError('CANCELLED', 'PDF compression cancelled.');
};

async function loadValidatedPdf(
  bytes: Uint8Array,
): Promise<{ lib: PdfLibModule; doc: LoadedPdfDoc }> {
  if (bytes.byteLength < 5 || !PDF_MAGIC.every((b, i) => bytes[i] === b))
    throw new PdfCompressError(
      'INVALID_PDF',
      'This file does not appear to be a valid PDF document.',
    );
  const { loadPdfLib, loadUnencryptedPdfDocument } = await import('@tools/engine-pdf');
  const lib = await loadPdfLib();
  try {
    return { lib, doc: await loadUnencryptedPdfDocument(bytes) };
  } catch (err: unknown) {
    if (err instanceof PdfCompressError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw /encrypt|password/i.test(msg)
      ? new PdfCompressError(
          'ENCRYPTED_PDF',
          'This PDF is password-protected or encrypted. Unlock it before compressing.',
        )
      : new PdfCompressError('INVALID_PDF', 'This file could not be read as a valid PDF document.');
  }
}

export async function inflateFlateStream(
  compressed: Uint8Array,
  maxOutputBytes?: number,
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const stream = new DecompressionStream(format);
      const writer = stream.writable.getWriter();
      let writeErr: unknown = null;
      const writeDone = writer
        .write(toExactArrayBuffer(compressed))
        .then(() => writer.close())
        .catch((e: unknown) => {
          writeErr = e;
        });
      const reader = stream.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (let res = await reader.read(); !res.done; res = await reader.read()) {
        chunks.push(res.value);
        total += res.value.byteLength;
        if (maxOutputBytes !== undefined && total > maxOutputBytes) {
          await reader.cancel().catch(() => undefined);
          await writer.abort().catch(() => undefined);
          await writeDone;
          return null;
        }
      }
      await writeDone;
      if (writeErr !== null) throw writeErr;
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      return merged;
    } catch {
      // try fallback
    }
  }
  return null;
}

function unpackToRgba(raw: Uint8Array, w: number, h: number, ch: 1 | 3): Uint8ClampedArray | null {
  const n = w * h;
  if (raw.byteLength < n * ch) return null;
  const rgba = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < n; p += 1) {
    const d = p * 4;
    if (ch === 3) {
      rgba[d] = raw[p * 3] ?? 0;
      rgba[d + 1] = raw[p * 3 + 1] ?? 0;
      rgba[d + 2] = raw[p * 3 + 2] ?? 0;
    } else {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = raw[p] ?? 0;
    }
    rgba[d + 3] = 255;
  }
  return rgba;
}

async function resizeRgba(
  rgba: Uint8ClampedArray,
  sw: number,
  sh: number,
  tw: number,
  th: number,
  device: DeviceProfile,
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number } | null> {
  if (typeof document === 'undefined') return null;
  const { clampCanvasDimensions, releaseCanvas } = await import('@tools/engine-image');
  const { width, height } = clampCanvasDimensions(tw, th, device);
  if (width === sw && height === sh) return { rgba, width: sw, height: sh };
  const [src, dst] = [document.createElement('canvas'), document.createElement('canvas')];
  try {
    [src.width, src.height, dst.width, dst.height] = [sw, sh, width, height];
    const [sCtx, dCtx] = [src.getContext('2d'), dst.getContext('2d')];
    if (!sCtx || !dCtx) return null;
    sCtx.putImageData(new ImageData(new Uint8ClampedArray(rgba), sw, sh), 0, 0);
    dCtx.imageSmoothingEnabled = true;
    dCtx.imageSmoothingQuality = 'high';
    dCtx.drawImage(src, 0, 0, width, height);
    return { rgba: dCtx.getImageData(0, 0, width, height).data, width, height };
  } finally {
    releaseCanvas(src);
    releaseCanvas(dst);
  }
}

async function createBrowserReencoder() {
  const { createImageCodecRunner, decodeImageToRgba } = await import('@tools/engine-image');
  const runner = createImageCodecRunner();
  const reencode: EmbeddedImageReencoder = async (inp) => {
    const dec =
      inp.kind === 'jpeg'
        ? await decodeImageToRgba(
            new Blob([toExactArrayBuffer(inp.bytes)], { type: 'image/jpeg' }),
            {
              maxWidth: inp.targetWidth,
              maxHeight: inp.targetHeight,
              device: inp.device,
              autoClampMobile: true,
            },
          )
        : await resizeRgba(
            new Uint8ClampedArray(inp.bytes),
            inp.width,
            inp.height,
            inp.targetWidth,
            inp.targetHeight,
            inp.device,
          );
    if (!dec) return null;
    if (inp.grayscale) {
      for (let i = 0; i < dec.rgba.length; i += 4) {
        const y = Math.round(
          0.299 * (dec.rgba[i] ?? 0) +
            0.587 * (dec.rgba[i + 1] ?? 0) +
            0.114 * (dec.rgba[i + 2] ?? 0),
        );
        dec.rgba[i] = dec.rgba[i + 1] = dec.rgba[i + 2] = y;
      }
    }
    const enc = await runner.encode({
      rgba: dec.rgba,
      width: dec.width,
      height: dec.height,
      format: 'jpeg',
      quality: inp.jpegQuality,
      allowNativeFallback: true,
    });
    return {
      bytes: enc.bytes,
      width: enc.width,
      height: enc.height,
      grayscaleApplied: inp.grayscale,
    };
  };
  return { reencode, dispose: () => runner.dispose() };
}

function resolveChannels(lib: PdfLibModule, ctx: PdfCtx, raw: PdfLookup): 1 | 3 | null {
  const res = ctx.lookup(raw);
  if (res === lib.PDFName.of('DeviceRGB')) return 3;
  if (res === lib.PDFName.of('DeviceGray')) return 1;
  if (
    res instanceof lib.PDFArray &&
    res.size() >= 2 &&
    ctx.lookup(res.get(0)) === lib.PDFName.of('ICCBased')
  ) {
    const p = ctx.lookup(res.get(1));
    const n = p instanceof lib.PDFRawStream ? p.dict.lookup(lib.PDFName.of('N')) : null;
    if (n instanceof lib.PDFNumber && (n.asNumber() === 1 || n.asNumber() === 3))
      return n.asNumber() === 1 ? 1 : 3;
  }
  return null;
}

function resolveFilter(
  lib: PdfLibModule,
  ctx: PdfCtx,
  raw: PdfLookup,
): 'none' | 'dct' | 'flate' | 'unsupported' {
  if (!raw) return 'none';
  let res = ctx.lookup(raw);
  if (res instanceof lib.PDFArray) {
    if (res.size() === 0) return 'none';
    if (res.size() !== 1) return 'unsupported';
    res = ctx.lookup(res.get(0));
  }
  if (res === lib.PDFName.of('DCTDecode')) return 'dct';
  return res === lib.PDFName.of('FlateDecode') ? 'flate' : 'unsupported';
}

function hasBadDecodeOrPredictor(
  lib: PdfLibModule,
  ctx: PdfCtx,
  rawDecode: PdfLookup,
  ch: 1 | 3,
  rawParms?: PdfLookup,
): boolean {
  if (rawDecode) {
    const dec = ctx.lookup(rawDecode);
    if (!(dec instanceof lib.PDFArray) || dec.size() !== ch * 2) return true;
    for (let c = 0; c < ch; c += 1) {
      const [lo, hi] = [ctx.lookup(dec.get(c * 2)), ctx.lookup(dec.get(c * 2 + 1))];
      if (
        !(lo instanceof lib.PDFNumber) ||
        !(hi instanceof lib.PDFNumber) ||
        lo.asNumber() !== 0 ||
        hi.asNumber() !== 1
      )
        return true;
    }
  }
  if (!rawParms) return false;
  const check = (d: unknown): boolean => {
    const p = d instanceof lib.PDFDict ? d.lookup(lib.PDFName.of('Predictor')) : null;
    return p instanceof lib.PDFNumber && p.asNumber() > 1;
  };
  const parms = ctx.lookup(rawParms);
  if (parms instanceof lib.PDFDict) return check(parms);
  if (parms instanceof lib.PDFArray) {
    for (let i = 0; i < parms.size(); i += 1) if (check(ctx.lookup(parms.get(i)))) return true;
  }
  return false;
}

const hasMetadata = (lib: PdfLibModule, doc: LoadedPdfDoc): boolean =>
  doc.catalog.has(lib.PDFName.of('Metadata')) ||
  Boolean(doc.context.trailerInfo.Info) ||
  [
    doc.getTitle(),
    doc.getAuthor(),
    doc.getSubject(),
    doc.getCreator(),
    doc.getProducer(),
    doc.getKeywords(),
  ].some((v) => typeof v === 'string' && v.length > 0);

export async function inspectPdfForCompression(
  bytes: Uint8Array,
): Promise<PdfCompressionInspection> {
  const { lib, doc } = await loadValidatedPdf(bytes);
  const { detectPdfSignatures } = await import('@tools/engine-pdf');
  const [sub, img] = [lib.PDFName.of('Subtype'), lib.PDFName.of('Image')];
  let embeddedImageCount = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects())
    if (obj instanceof lib.PDFRawStream && obj.dict.get(sub) === img) embeddedImageCount += 1;
  const sig = await detectPdfSignatures(doc);
  return {
    pageCount: doc.getPageCount(),
    embeddedImageCount,
    hasSignatures: sig.hasSignatures,
    signatureCount: sig.signatureCount,
    signatureFieldNames: sig.fieldNames,
    hasMetadata: hasMetadata(lib, doc),
  };
}

async function optimizeImages(
  lib: PdfLibModule,
  doc: LoadedPdfDoc,
  pass: ImagePassConfig,
  reencode: EmbeddedImageReencoder,
  device: DeviceProfile,
  signal?: AbortSignal,
): Promise<{ optimized: number; inspected: number }> {
  const { PDFBool, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef } = lib;
  const k = (n: string) => PDFName.of(n);
  const pageDims = new Map<string, { width: number; height: number }>();
  let fallback = { width: 612, height: 792 };
  for (const p of doc.getPages()) {
    const d = p.getSize();
    if (d.width * d.height > fallback.width * fallback.height) fallback = d;
    const xObj = p.node.Resources()?.lookup(k('XObject'));
    if (xObj instanceof PDFDict) {
      for (const [, v] of xObj.entries()) {
        if (!(v instanceof PDFRef)) continue;
        const prev = pageDims.get(v.toString());
        if (!prev || d.width * d.height > prev.width * prev.height) pageDims.set(v.toString(), d);
      }
    }
  }

  let [optimized, inspected] = [0, 0];
  const candidates = doc.context
    .enumerateIndirectObjects()
    .filter(
      (e): e is [typeof PDFRef.prototype, typeof PDFRawStream.prototype] =>
        e[1] instanceof PDFRawStream && e[1].dict.get(k('Subtype')) === k('Image'),
    );

  for (const [ref, stream] of candidates) {
    throwIfAborted(signal);
    inspected += 1;
    const d = stream.dict;
    const mask = d.lookup(k('ImageMask'));
    if ((mask instanceof PDFBool && mask.asBoolean()) || d.has(k('Mask')) || d.has(k('SMask')))
      continue;
    const [wO, hO] = [d.lookup(k('Width')), d.lookup(k('Height'))];
    if (!(wO instanceof PDFNumber) || !(hO instanceof PDFNumber)) continue;
    const [w, h] = [Math.round(wO.asNumber()), Math.round(hO.asNumber())];
    if (w <= 16 || h <= 16) continue;

    const filter = resolveFilter(lib, doc.context, d.get(k('Filter')));
    if (filter === 'unsupported') continue;
    const ch = resolveChannels(lib, doc.context, d.get(k('ColorSpace')));
    if (!ch || hasBadDecodeOrPredictor(lib, doc.context, d.get(k('Decode')), ch)) continue;
    const pd = pageDims.get(ref.toString()) ?? fallback;
    const tgt = computeDownsampledImageDimensions(w, h, pd.width, pd.height, pass.dpi);

    let reenc: ReencodedEmbeddedImage | null = null;
    try {
      let kind: 'jpeg' | 'rgba' = 'jpeg';
      let payload: Uint8Array = stream.contents;
      if (filter !== 'dct') {
        const bpc = d.lookup(k('BitsPerComponent'));
        if ((bpc instanceof PDFNumber ? bpc.asNumber() : 8) !== 8) continue;
        if (hasBadDecodeOrPredictor(lib, doc.context, undefined, ch, d.get(k('DecodeParms'))))
          continue;
        const maxOut = Math.min(
          Math.max(w * h * 4 + h * 2 + 4096, stream.contents.byteLength * 4),
          MAX_FLATE_BYTES,
        );
        const raw =
          filter === 'flate' ? await inflateFlateStream(stream.contents, maxOut) : stream.contents;
        const rgba = raw ? unpackToRgba(raw, w, h, ch) : null;
        if (!rgba) continue;
        kind = 'rgba';
        payload = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
      }
      reenc = await reencode({
        kind,
        bytes: payload,
        width: w,
        height: h,
        targetWidth: tgt.width,
        targetHeight: tgt.height,
        jpegQuality: pass.jpegQuality,
        grayscale: pass.grayscale,
        device,
      });
    } catch {
      continue;
    }

    if (
      !reenc ||
      reenc.bytes.byteLength === 0 ||
      reenc.bytes.byteLength >= stream.contents.byteLength
    )
      continue;
    doc.context.assign(
      ref,
      PDFRawStream.of(
        doc.context.obj({
          Type: 'XObject',
          Subtype: 'Image',
          Width: reenc.width,
          Height: reenc.height,
          ColorSpace: 'DeviceRGB',
          BitsPerComponent: 8,
          Filter: 'DCTDecode',
          Length: reenc.bytes.byteLength,
        }),
        reenc.bytes,
      ),
    );
    optimized += 1;
  }
  return { optimized, inspected };
}

export async function compressPdfDocument(
  inputBytes: Uint8Array,
  settings: CompressionSettings,
  options: CompressPdfOptions,
): Promise<CompressPdfResult> {
  throwIfAborted(options.signal);
  const { lib, doc: initialDoc } = await loadValidatedPdf(inputBytes);
  const { stripPdfMetadata } = await import('@tools/engine-pdf');
  const device = options.device ?? detectDeviceProfile();
  const targetBytes = getTargetSizeBytes(settings.targetPreset);
  const mustUseStripped = settings.stripMetadata && hasMetadata(lib, initialDoc);
  const stripAndSave = async (doc: LoadedPdfDoc): Promise<Uint8Array> => {
    stripPdfMetadata(doc, lib.PDFName);
    return doc.save({ useObjectStreams: true });
  };
  const finish = (
    cand: Uint8Array,
    imagesOptimized: number,
    imagesInspected: number,
    passesRun: number,
    finalPass: ImagePassConfig | null,
  ): CompressPdfResult => {
    options.onProgress?.(100);
    const telemetry = computeCompressionTelemetry(inputBytes.byteLength, cand.byteLength, {
      targetBytes,
      mustUseCandidate: mustUseStripped,
    });
    return {
      outputBytes: telemetry.keptOriginal ? inputBytes : cand,
      telemetry,
      imagesOptimized: telemetry.keptOriginal ? 0 : imagesOptimized,
      imagesInspected,
      passesRun,
      finalPass,
    };
  };

  options.onProgress?.(10);
  if (settings.mode === 'lossless') {
    const pre = settings.stripMetadata ? await stripAndSave(initialDoc) : inputBytes;
    throwIfAborted(options.signal);
    options.onProgress?.(45);
    const comp = await options.compactPdf(pre, { signal: options.signal });
    return finish(mustUseStripped && pre.byteLength < comp.byteLength ? pre : comp, 0, 0, 1, null);
  }

  const ladder = buildTargetCompressionLadder(settings);
  const reencBox: { current: Awaited<ReturnType<typeof createBrowserReencoder>> | null } = {
    current: null,
  };
  const reencodeFn: EmbeddedImageReencoder = async (inp) => {
    if (options.reencodeImage) return options.reencodeImage(inp);
    reencBox.current ??= await createBrowserReencoder();
    return reencBox.current.reencode(inp);
  };

  let bestBytes: Uint8Array | null = null;
  let [bestOpt, bestInsp, passesRun] = [0, 0, 0];
  let bestPass: ImagePassConfig | null = null;

  try {
    for (const [i, pass] of ladder.entries()) {
      throwIfAborted(options.signal);
      passesRun += 1;
      const doc =
        i === 0 ? initialDoc : await lib.PDFDocument.load(inputBytes, { updateMetadata: false });
      const { optimized, inspected } = await optimizeImages(
        lib,
        doc,
        pass,
        reencodeFn,
        device,
        options.signal,
      );
      if (settings.stripMetadata) stripPdfMetadata(doc, lib.PDFName);
      const mid = await doc.save({ useObjectStreams: true });
      throwIfAborted(options.signal);
      const comp = await options.compactPdf(mid, { signal: options.signal });
      options.onProgress?.(Math.min(98, Math.round(((i + 1) / ladder.length) * 90) + 8));
      if (!bestBytes || comp.byteLength < bestBytes.byteLength) {
        [bestBytes, bestOpt, bestInsp, bestPass] = [comp, optimized, inspected, pass];
      }
      if ((targetBytes !== null && comp.byteLength <= targetBytes) || inspected === 0) break;
    }
  } finally {
    reencBox.current?.dispose();
  }

  let cand = bestBytes ?? inputBytes;
  if (mustUseStripped && cand.byteLength >= inputBytes.byteLength) {
    const stripped = await stripAndSave(
      await lib.PDFDocument.load(inputBytes, { updateMetadata: false }),
    );
    if (stripped.byteLength < cand.byteLength) [cand, bestOpt] = [stripped, 0];
  }
  return finish(cand, bestOpt, bestInsp, passesRun, bestPass);
}

export async function renderPdfFirstPagePreview(
  bytes: Uint8Array,
  opts: { readonly isMobile?: boolean; readonly signal?: AbortSignal } = {},
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  throwIfAborted(opts.signal);
  const { renderPdfPageToBlob } = await import('@tools/engine-pdf');
  const res = await renderPdfPageToBlob(bytes, 1, {
    dpi: 120,
    isMobile: opts.isMobile ?? false,
    background: '#ffffff',
    mime: 'image/jpeg',
    quality: 0.88,
    signal: opts.signal,
  });
  return res?.blob ?? null;
}

export async function buildCompressedBatchZip(entries: readonly BatchZipEntry[]): Promise<Blob> {
  const { downloadZip } = await import('client-zip');
  const uniqueNames = makeUniquePdfZipNames(entries.map((e) => e.name));
  return downloadZip(
    entries.map((e, i) => ({ name: uniqueNames[i] ?? e.name, input: toExactArrayBuffer(e.bytes) })),
  ).blob();
}
