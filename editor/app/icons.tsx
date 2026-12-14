/** The editor's icons: one 16-px line set, drawn with the text colour. Decorative: the button around an icon carries the name. */
const PATHS = {
  play: <path d="M5 3.2v9.6l7.4-4.8z" fill="currentColor" stroke="none" />,
  pause: <path d="M5.5 3.5v9M10.5 3.5v9" />,
  prev: (
    <>
      <path d="M4 3.5v9" />
      <path d="M12 3.5 6.5 8l5.5 4.5z" fill="currentColor" />
    </>
  ),
  next: (
    <>
      <path d="M12 3.5v9" />
      <path d="M4 3.5 9.5 8 4 12.5z" fill="currentColor" />
    </>
  ),
  start: (
    <>
      <path d="M3.5 3.5v9" />
      <path d="M12.5 3.5 6 8l6.5 4.5z" fill="currentColor" />
    </>
  ),
  reset: (
    <>
      <path d="M3.2 8.5a4.8 4.8 0 1 0 1.4-3.9" />
      <path d="M4.3 2.3v2.6h2.6" />
    </>
  ),
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  chev: <path d="M6 4l4 4-4 4" />,
  down: <path d="M4.5 6.5 8 10l3.5-3.5" />,
  sound: (
    <>
      <path d="M2.5 6h2.4L8.5 3v10L4.9 10H2.5z" />
      <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.8a6 6 0 0 1 0 8.4" />
    </>
  ),
  mute: (
    <>
      <path d="M2.5 6h2.4L8.5 3v10L4.9 10H2.5z" />
      <path d="M11 6l3.5 4M14.5 6 11 10" />
    </>
  ),
  moon: <path d="M13 9.6A5.4 5.4 0 0 1 6.4 3a5.4 5.4 0 1 0 6.6 6.6z" />,
  sun: (
    <>
      <circle cx="8" cy="8" r="2.8" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1" />
      <path d="M10.5 5.5V3.6a.6.6 0 0 0-.6-.6H3.6a.6.6 0 0 0-.6.6v6.3a.6.6 0 0 0 .6.6h1.9" />
    </>
  ),
  check: <path d="M3.5 8.5l3 3 6-7" />,
  x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  alert: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.8v3.8M8 11v.2" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.8V8l2.2 1.5" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.2V11M8 5v.2" />
    </>
  ),
  engine: (
    <>
      <path d="M8 1.8l5.5 3.1v6.2L8 14.2l-5.5-3.1V4.9z" />
      <path d="M2.5 4.9 8 8l5.5-3.1M8 8v6.2" />
    </>
  ),
  image: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M2.5 11.5 6 8l3 3 2-2 2.5 2.5" />
      <circle cx="10.5" cy="6" r="1" />
    </>
  ),
  video: (
    <>
      <rect x="2" y="3.5" width="9" height="9" rx="1" />
      <path d="M11 6.8 14 5v6l-3-1.8" />
    </>
  ),
  text: <path d="M3.5 4h9M8 4v8.5" />,
  data: (
    <>
      <ellipse cx="8" cy="4" rx="5" ry="1.8" />
      <path d="M3 4v8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V4M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8" />
    </>
  ),
  texture: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
      <path d="M2.5 6.2h11M2.5 9.8h11M6.2 2.5v11M9.8 2.5v11" />
    </>
  ),
  audio: <path d="M6 12.5V3.5l7-1.5v9M6 12.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM13 11a2 2 0 1 1-4 0 2 2 0 0 1 4 0z" />,
  neural: (
    <>
      <circle cx="4" cy="4.5" r="1.6" />
      <circle cx="4" cy="11.5" r="1.6" />
      <circle cx="12" cy="8" r="1.6" />
      <path d="M5.5 5.2l5 2.2M5.5 10.8l5-2.2" />
    </>
  ),
  stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor" stroke="none" />,
  dot3: <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />,
  key: <path d="M8 2.8 13.2 8 8 13.2 2.8 8z" />,
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  eye: (
    <>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
      <path d="M2.5 2.5l11 11" />
    </>
  ),
  person: (
    <>
      <circle cx="8" cy="5.2" r="2.4" />
      <path d="M3.2 13.5a4.8 4.8 0 0 1 9.6 0" />
    </>
  ),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, small }: { name: IconName; small?: boolean }): React.ReactElement {
  return (
    <svg className={small ? 'ic sm' : 'ic'} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}

/** The icon for a layer kind or an artifact kind. */
export function kindIcon(kind: string): IconName {
  switch (kind) {
    case 'procedural':
    case 'engine':
    case 'model':
      return 'engine';
    case 'image':
    case 'sprite-pack':
      return 'image';
    case 'video':
      return 'video';
    case 'text':
      return 'text';
    case 'texture':
      return 'texture';
    case 'audio':
      return 'audio';
    default:
      return 'data';
  }
}
