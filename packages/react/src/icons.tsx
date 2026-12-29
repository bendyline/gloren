import type { ReactNode } from 'react';

const HORIZON = 'M2.5 14.5h15';
const PATHS = {
  /** The logo in one color, to be filled. Without the gap, sun and horizon would look like a hat. */
  gloren: 'M2 14.5h16M5 11.1a5 5 0 0 1 10 0z',
  back: 'M12.5 4.5 7 10l5.5 5.5',
  forward: 'M7.5 4.5 13 10l-5.5 5.5',
  reload: 'M15.5 10a5.5 5.5 0 1 1-1.7-4M14 2.8V6h-3.2',
  stop: 'm5.5 5.5 9 9m0-9-9 9',
  close: 'm6 6 8 8m0-8-8 8',
  plus: 'M10 4.5v11M4.5 10h11',
  star: 'm10 3.2 2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7L3.2 8.2l4.7-.7z',
  pin: 'M7 3.5h6M8 3.5V9l-2.5 3h9L12 9V3.5M10 12v5',
  download: 'M10 3.5v8.5m-3.5-3L10 12.5 13.5 9M4 16h12',
  menu: 'M4.5 6h11M4.5 10h11M4.5 14h11',
  search: 'M13 13l3.5 3.5M14 8.8a5.2 5.2 0 1 1-10.4 0 5.2 5.2 0 0 1 10.4 0z',
  page: 'M5.5 3h6L15 6.5V17H5.5zM11.5 3v3.5H15',
  tab: 'M3.5 5.5h13v9h-13zM3.5 8.5h13',
  secure: 'M5.5 9h9v7h-9zM7.5 9V6.5a2.5 2.5 0 0 1 5 0V9',
  insecure: 'M10 3.5 17 16H3zM10 8v4M10 13.7v.6',
  sound: 'M4 8v4h2.5L10 15V5L6.5 8zM12.7 7.5a3.6 3.6 0 0 1 0 5M14.7 5.5a6.4 6.4 0 0 1 0 9',
  muted: 'M4 8v4h2.5L10 15V5L6.5 8zM13 8l4 4m0-4-4 4',
  up: 'M5 12.5 10 7.5l5 5',
  down: 'M5 7.5l5 5 5-5',
  toolbox: 'M3 8h14v8H3zM7.5 8V5h5v3M3 11.5h14M10 10.3v2.4',
  minus: 'M4.5 10h11',
  print: 'M6 7V3.5h8V7M6 14H4V7.5h12V14h-2M6.5 11.5h7v5h-7z',
  folder: 'M3 5.5h5l1.5 2H17v8.5H3z',
  save: 'M4.5 3.5H13L15.5 6v10.5h-11zM7 3.5V7h5V3.5M7 16.5v-5h6v5',
  copy: 'M7.5 7.5h8v9h-8zM12.5 7.5v-4h-8v9h3',
  expand: 'M4 7.5V4h3.5M12.5 4H16v3.5M16 12.5V16h-3.5M7.5 16H4v-3.5',
  code: 'm7 6-4 4 4 4M13 6l4 4-4 4M11.3 4.5l-2.6 11',
  inspect: 'M3.5 4.5h13v11h-13zM6.2 8l2 2-2 2M10 12.5h4',
  list: 'M8 5.5h8.5M8 10h8.5M8 14.5h8.5M3.8 5.5h.9M3.8 10h.9M3.8 14.5h.9',
  history: 'M10 6.3v4l2.7 1.7M16.5 10a6.5 6.5 0 1 1-2-4.7M16.3 2.8v3h-3',
  settings:
    'M3.5 6.5h6.9M14 6.5h2.5M3.5 13.5H6M9.6 13.5h6.9M12.2 4.7a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM7.8 11.7a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z',
  private:
    'M3 8.3c2-1 4.6-1 7 .2 2.4-1.2 5-1.2 7-.2 0 3.2-1.3 4.9-3.3 4.9-1.8 0-2.5-1.7-3.7-1.7s-1.9 1.7-3.7 1.7C4.3 13.2 3 11.5 3 8.3z',
  reopen: 'M7.5 4.5 4 8l3.5 3.5M4 8h7.5a4 4 0 0 1 0 8H8',
  trash: 'M4 5.5h12M8 5.5v-2h4v2M5.5 5.5l.8 11h7.4l.8-11',
  notebook: 'M5.5 3.5h10v13h-10zM5.5 6.5h-2M5.5 10h-2M5.5 13.5h-2M8.5 7h4M8.5 10h4',
  like: 'M10 16.2 4.5 10.8a3.4 3.4 0 0 1 4.8-4.8l.7.7.7-.7a3.4 3.4 0 0 1 4.8 4.8z',
  repost:
    'M5.5 12.5v-5a2 2 0 0 1 2-2H12M3.3 10.3l2.2 2.4 2.2-2.4M14.5 7.5v5a2 2 0 0 1-2 2H8M16.7 9.7l-2.2-2.4-2.2 2.4',
  reply: 'M4 5.5h12v8h-6l-3 3v-3H4z',
  /** For a site where a like is a vote. */
  arrow: 'M10 3.5 4 10h3.5v6h5v-6H16z',
  check: 'm4.5 10.5 3.5 3.5 7.5-8',
  pen: 'M4.5 15.5l.7-3L13 4.7l2.3 2.3-7.8 7.8zM11.5 6.2l2.3 2.3',
  dawn: `${HORIZON}M5 14.5a5 5 0 0 1 10 0M10 4v2.5M3.9 7.4l1.7 1.7M16.1 7.4l-1.7 1.7`,
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, filled = false }: { name: IconName; filled?: boolean }) {
  return (
    <svg className="gl-icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[name]} fill={filled ? 'currentColor' : 'none'} />
    </svg>
  );
}

/** The icon `dawn` while something goes on: the sun comes up, shines, and begins again. */
export function Sunrise() {
  return (
    <svg className="gl-icon gl-sunrise" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {/* It ends at the horizon, so that nobody sees the sun below it. */}
      <svg width="20" height="14.5" aria-hidden="true">
        <circle className="gl-sun" cx="10" cy="14.5" r="5" />
      </svg>
      {/* Three rays, each with a length of 1, so that all three grow from the sun at once. */}
      <path className="gl-rays" pathLength="3" d="M10 6.5V4M5.6 9.1 3.9 7.4M14.4 9.1l1.7-1.7" />
      <path d={HORIZON} />
    </svg>
  );
}

/** The icon of a site, or a plain page where it has none. */
export function SiteIcon({ icon }: { icon: string | null }) {
  return icon ? (
    <img className="gl-site-icon" src={icon} alt="" draggable={false} />
  ) : (
    <Icon name="page" />
  );
}

export function IconButton({
  name,
  label,
  filled = false,
  pressed,
  disabled = false,
  icon = <Icon name={name} filled={filled} />,
  onClick,
  children,
}: {
  name: IconName;
  label: string;
  filled?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  /** In place of the one with this name, such as while it moves. */
  icon?: ReactNode;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="gl-icon-button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {children}
    </button>
  );
}
