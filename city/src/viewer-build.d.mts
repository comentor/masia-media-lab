/** Where `build:viewer` writes the static viewer. */
export declare const VIEWER_DIST: string;

/** Build the viewer. With `write: false` nothing touches the disk and the files come back by their path in the folder. */
export declare function buildViewer(opts?: { outdir?: string; write?: boolean }): Promise<Map<string, Uint8Array>>;
