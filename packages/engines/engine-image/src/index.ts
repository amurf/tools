export {
  ImageEngineError,
  clampCanvasDimensions,
  computeAspectFitDimensions,
  decodeImageToRgba,
  hasWebpSignature,
  imageFormatToExtension,
  imageFormatToMime,
  releaseCanvas,
  type CanvasClampOptions,
  type ClampedDimensions,
  type DecodeImageToRgbaOptions,
  type DecodedRgbaImage,
  type ImageCodecFormat,
  type ImageEngineErrorCode,
} from './canvas-clamping.ts';

export {
  createImageCodecRunner,
  encodeCanvasToCleanImage,
  encodeRgbaWithNativeCanvas,
  type CanvasToBlobLike,
  type CreateImageCodecRunnerOptions,
  type EncodeCanvasToCleanImageOptions,
  type EncodeImageOptions,
  type EncodedImageResult,
  type ImageCodecRunner,
} from './codec-runner.ts';

export {
  stripImageMetadataLossless,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata,
  type LosslessStripResult,
} from './metadata-strip.ts';
