export type PdfEngineErrorCode = 'ENCRYPTED_PDF' | 'INVALID_PDF' | 'CANCELLED' | 'RENDER_FAILED';

const PDF_ENGINE_ERROR_CODES = new Set<string>([
  'ENCRYPTED_PDF',
  'INVALID_PDF',
  'CANCELLED',
  'RENDER_FAILED',
]);

export class PdfEngineError extends Error {
  readonly code: PdfEngineErrorCode;

  constructor(code: PdfEngineErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PdfEngineError';
    this.code = code;
  }
}

export function isPdfEngineError(error: unknown): error is PdfEngineError {
  if (error instanceof PdfEngineError) return true;
  if (!(error instanceof Error) || error.name !== 'PdfEngineError') return false;
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' && PDF_ENGINE_ERROR_CODES.has(code);
}
