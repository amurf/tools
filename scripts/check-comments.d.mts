export interface ExtractedComment {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly endLine: number;
  readonly raw: string;
  readonly exempt: boolean;
}

export interface FileCommentSummary {
  readonly count: number;
  readonly lines: readonly number[];
}

export interface RatchetEvaluation {
  readonly ok: boolean;
  readonly regressions: readonly string[];
  readonly slack: readonly string[];
  readonly invalid: readonly string[];
}

export const DEFAULT_RATCHET_FILENAME: string;
export function isExemptDirective(rawText: string, offset?: number): boolean;
export function extractJsTsComments(source: string, fileName?: string): ExtractedComment[];
export function extractCssComments(source: string): ExtractedComment[];
export function extractVueComments(source: string, fileName?: string): ExtractedComment[];
export function extractProseComments(source: string, fileName: string): ExtractedComment[];
export function listCoveredFiles(rootDir?: string): string[];
export function scanProseComments(rootDir?: string): {
  readonly checkedFileCount: number;
  readonly byFile: Map<string, FileCommentSummary>;
};
export function evaluateCommentRatchet(
  actualByFile: ReadonlyMap<string, FileCommentSummary>,
  ratchet: Readonly<Record<string, number>>,
): RatchetEvaluation;
export function serializeRatchet(actualByFile: ReadonlyMap<string, FileCommentSummary>): string;
