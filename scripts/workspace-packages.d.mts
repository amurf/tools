export declare const NON_TOOL_SCOPED_PACKAGES: ReadonlySet<string>;
export declare function isToolPackageSlug(slug: string | undefined): boolean;
export declare const TOOL_PACKAGE_NAME_RE: RegExp;
export declare const TOOL_PACKAGE_SPECIFIER_RE: RegExp;
export declare const ENGINE_PACKAGE_SPECIFIER_RE: RegExp;
export declare function toToolChunkName(pkgSlug: string): string;
