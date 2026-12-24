export {
  getPageGeometryFromPdfLibPage,
  getVisualPageSize,
  normalizedVisualPointToPdf,
  normalizedVisualRectToPdfPlacement,
  normalizePdfRotation,
  pdfPointToNormalizedVisual,
  viewportPixelPointToPdf,
  type PdfBox,
  type PdfPageGeometry,
  type PdfPoint,
  type PdfStampPlacement,
  type ViewportPixelPoint,
} from './geometry.ts';

export {
  findUnsupportedWinAnsiChars,
  isWinAnsiChar,
  normalizeWinAnsiText,
  type NormalizeWinAnsiOptions,
} from './winansi.ts';

export {
  PDF_MAX_THUMBNAIL_PIXELS,
  PDF_MOBILE_MAX_RASTER_PIXELS,
  computePdfRasterScale,
  computePdfThumbnailScale,
  createEphemeralPdfSession,
  loadPdfJs,
  type EphemeralPdfSession,
  type PdfJsDocumentLoadingTask,
  type PdfJsModule,
} from './pdfjs-runner.ts';

export {
  detectPdfSignatures,
  loadPdfLib,
  stampImageOnPdfPage,
  stampTextOnPdfPage,
  stripPdfMetadata,
  type PdfLibModule,
  type PdfSignatureDetectionResult,
  type StampImageOptions,
  type StampTextOptions,
  type StampTextResult,
} from './pdflib-helpers.ts';
