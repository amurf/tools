export {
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
} from './canvas-clamping.ts';

export {
  ImageEngineError,
  createImageCodecRunner,
  encodeRgbaWithNativeCanvas,
  type CreateImageCodecRunnerOptions,
  type EncodeImageOptions,
  type EncodedImageResult,
  type ImageCodecRunner,
  type ImageEngineErrorCode,
} from './codec-runner.ts';

export { stripJpegMetadata, stripPngMetadata } from './metadata-strip.ts';
