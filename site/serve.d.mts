/** The path GitHub Pages serves this repository's site under. */
export declare const BASE: string;
/** Where `build` writes the site. */
export declare const SITE_DIST: string;

export interface SiteServer {
  /** http://127.0.0.1:port */
  origin: string;
  /** origin + base */
  url: string;
  /** Every request the server answered, in order. */
  log: { path: string; status: number }[];
  close(): Promise<void>;
}

/** Serve a built site under `base` on 127.0.0.1, the way GitHub Pages answers a project site. */
export declare function serveSite(opts?: { dir?: string; base?: string; port?: number }): Promise<SiteServer>;
