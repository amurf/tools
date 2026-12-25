declare module 'tesseract.js-core/tesseract-core-lstm.wasm?url' {
  const url: string;
  export default url;
}

declare module 'tesseract.js-core/tesseract-core-lstm.js' {
  type TesseractCoreRawFactory = (options?: Record<string, unknown>) => Promise<unknown>;
  const factory: TesseractCoreRawFactory;
  export default factory;
}
