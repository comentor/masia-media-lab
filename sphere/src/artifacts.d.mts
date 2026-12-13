export interface Artifact {
  id: string;
  kind: 'model' | 'texture' | 'sprite-pack' | 'image' | 'video' | 'audio' | 'data' | 'engine';
  title: string;
  src: string;
  sha256?: string;
  bytes?: number;
  note?: string;
}
export declare const PKG_ROOT: string;
export declare const FILM_DIR: string;
export declare const ARTIFACTS_FILE: string;
export declare function isUrl(src: string): boolean;
export declare function readArtifacts(file?: string): Artifact[];
export declare function writeArtifacts(list: readonly Artifact[], file?: string): void;
export declare function artifactPath(a: Artifact): string | null;
export declare function srcOf(path: string): string;
export declare function skinFile(id: string, list?: readonly Artifact[]): string;
export declare function digest(bytes: Uint8Array): { sha256: string; bytes: number };
export declare function upsertArtifact(list: readonly Artifact[], a: Artifact): Artifact[];
