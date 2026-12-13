/** Each viewer: the package that builds it, where its `build:viewer` writes, and the folder it gets on the site. */
export declare const VIEWERS: readonly { pkg: string; from: string; to: string }[];

/**
 * Build the viewers and assemble the site in `out` (default site/dist/), which is emptied first. `quiet` keeps the builds'
 * output, and shows it only if they fail.
 */
export declare function buildSite(out?: string, opts?: { quiet?: boolean }): { path: string; bytes: number }[];
