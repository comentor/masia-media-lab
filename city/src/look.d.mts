/** How the beauty pass is lit and coloured; the other passes do not depend on it. */
export type Look = 'default' | 'vacuum';

/** Every look, the default first. */
export declare const LOOKS: readonly Look[];
export declare const DEFAULT_LOOK: Look;

export declare function isLook(text: unknown): text is Look;

/** The look `text` names; throws on anything else. */
export declare function parseLook(text: unknown): Look;
