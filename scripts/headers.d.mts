export interface HeaderRule {
  readonly pattern: string;
  readonly headers: ReadonlyArray<readonly [name: string, value: string | null]>;
}

export declare const REQUIRED_CSP_DIRECTIVES: readonly string[];
export declare const REQUIRED_SECURITY_HEADERS: Readonly<Record<string, string>>;
export declare const IMMUTABLE_ASSET_CACHE_CONTROL: string;

export declare function parseHeadersFile(content: string): HeaderRule[];
export declare function getHeadersForPath(
  rules: readonly HeaderRule[],
  pathname: string,
): Record<string, string>;
