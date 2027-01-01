export declare const HOME_DESC: string;
export declare const ABOUT_DESC: string;

export interface SeoToolRef {
  readonly id: string;
  readonly route: string;
  readonly name: string;
}

export interface SeoToolCopyEntry {
  readonly summary: string;
}

export interface RouteSeoInfo {
  readonly desc: string;
  readonly schemaType: string | null;
  readonly microdata: readonly string[];
}

export declare function replaceHtmlTitle(html: string, title: string): string;

export declare function resolveRouteSeo(options: {
  readonly route: string;
  readonly canonicalUrl: string;
  readonly siteName: string;
  readonly tools: readonly SeoToolRef[];
  readonly toolCopy: Readonly<Record<string, SeoToolCopyEntry>>;
}): RouteSeoInfo;

export declare function injectRouteHeadMeta(
  html: string,
  options: {
    readonly route: string;
    readonly title: string;
    readonly origin: string;
    readonly siteName: string;
    readonly tools: readonly SeoToolRef[];
    readonly toolCopy: Readonly<Record<string, SeoToolCopyEntry>>;
    readonly fontHref?: string | null;
  },
): string;

export declare function getRouteSourcePaths(
  route: string,
  toolPackagesByRoute: Readonly<Record<string, string>>,
): readonly string[];

export declare function buildSitemapXml(options: {
  readonly routes: readonly string[];
  readonly origin: string;
  readonly getLastMod?: (route: string) => string | null;
}): string;
