// icons.tsx — the app's one icon set: 24×24 line drawings with the same stroke (no icon font download).
import type { ReactNode } from 'react';
import type { PillIcon } from '@campus-nav/core';
import type { CameraMode } from '../map/MapView';
import type { NavMode } from '../nav/modes';

const SIZE = 22;

function Icon({ children, size = SIZE }: { children: ReactNode; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} style={{ zoom: 'var(--icon-scale, 1)' }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden>
      {children}
    </svg>
  );
}
const drawing = (children: ReactNode) => () => <Icon>{children}</Icon>;

export const ShareIcon = drawing(<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />);
export const ScanIcon = drawing(<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" />);
export const SearchIcon = drawing(<path d="M4 11a7 7 0 1 0 14 0 7 7 0 1 0-14 0M20.5 20.5 16 16" />);
export const DisplayIcon = drawing(<path d="M4 19 9 5l5 14M5.8 14h6.4M15 19l3-8 3 8M15.9 16.5h4.2" />);
export const CloseIcon = drawing(<path d="M6 6l12 12M18 6 6 18" />);
export const CheckIcon = drawing(<path d="M5 12.5l4.5 4.5L19 7.5" />);
export const OverviewIcon = drawing(<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5M9 15l6-6" />);
export const RecenterIcon = drawing(<path d="M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M12 2v3M12 19v3M2 12h3M19 12h3M12 12v.01" />);
export const GpsIcon = drawing(<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 10v.01" />);
export const OutsideIcon = drawing(<path d="M12 3l5 8h-3l4 6H6l4-6H7zM12 17v4" />);
export const StepFreeIcon = drawing(<path d="M11 4v.01M11 8v5h5l2.5 5H20M11 10h4M8 12.5a4.5 4.5 0 1 0 5.8 6" />);
export const CalendarIcon = drawing(<path d="M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 3v4M16 3v4M4 10h16" />);
export const SeatIcon = drawing(<path d="M7 4v10h10M17 14v6M7 14v6M7 9h7" />);
export const ReportIcon = drawing(<path d="M5 21V4h12l-2 4.5 2 4.5H5" />);
export const ToursIcon = drawing(<path d="M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7" />);
export const ExitIcon = drawing(<path d="M13 4H6v16h7M10 12h11M17.5 8.5 21 12l-3.5 3.5" />);
export const LayersIcon = drawing(<path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5" />);
export const TrophyIcon = drawing(<path d="M8 4h8v6a4 4 0 0 1-8 0zM8 6H4.5c0 3 1.2 4.6 3.7 5M16 6h3.5c0 3-1.2 4.6-3.7 5M12 14v4M8.5 21h7M10 18h4v3h-4z" />);
export const ClockIcon = drawing(<path d="M3.5 12a8.5 8.5 0 1 0 17 0 8.5 8.5 0 1 0-17 0M12 7v5.2l3.5 2" />);
export const HistoryIcon = drawing(<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4M12 8v4.3l3 1.7" />);
export const FlagIcon = drawing(<path d="M6 21V4M6 5h11l-2.2 3.5L17 12H6" />);

/** Turn arrows and what waits at the end of a step (Camera guide, AR, the large turn arrow). */
export const TURN_PATHS: Record<PillIcon, string> = {
  left: 'M19 19v-5a4 4 0 0 0-4-4H5M10 5l-5 5 5 5',
  right: 'M5 19v-5a4 4 0 0 1 4-4h10M14 5l5 5-5 5',
  uturn: 'M7 20V10a5 5 0 0 1 10 0v7M13 13l4 4 4-4',
  straight: 'M12 20V4M6 10l6-6 6 6',
  stairs: 'M4 19h4v-4h4v-4h4V7h4',
  door: 'M6 21V4h12v17M3 21h18M14.5 12.5v.5',
  arrive: 'M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 10v.01',
};
export const MoreIcon = () => (
  <Icon>
    <path d="M5 12v.01M12 12v.01M19 12v.01" strokeWidth="3.4" />
  </Icon>
);
export const ChevronIcon = ({ up }: { up?: boolean }) => (
  <Icon size={16}>
    <path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
  </Icon>
);
export const StarIcon = ({ filled }: { filled: boolean }) => (
  <Icon>
    <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill={filled ? 'currentColor' : 'none'} />
  </Icon>
);
export const SpeakerIcon = ({ on }: { on: boolean }) => (
  <Icon>
    <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
    <path d={on ? 'M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13' : 'm16 9 5 6M21 9l-5 6'} />
  </Icon>
);

/** The ways the map can turn (Map orientation). */
export const ORIENTATION_ICONS: Record<CameraMode, ReactNode> = {
  facing: (
    <Icon>
      <path d="M9 9h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z" />
      <path d="M12 2l3 3.5H9z" fill="currentColor" />
    </Icon>
  ),
  north: (
    <Icon>
      <path d="M8 21v-7l8 7v-7M12 3v7M9 5.5 12 2.5l3 3" />
    </Icon>
  ),
  heading: (
    <Icon>
      <path d="M12 3l6.5 17-6.5-3.5L5.5 20z" fill="currentColor" />
    </Icon>
  ),
  free: (
    <Icon>
      <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" />
    </Icon>
  ),
};

/** The navigation modes. */
export const MODE_ICONS: Record<NavMode, ReactNode> = {
  steps: (
    <Icon>
      <path d="M9 6h11M9 12h11M9 18h11M4.5 6v.01M4.5 12v.01M4.5 18v.01" />
    </Icon>
  ),
  walk: (
    <Icon>
      <path d="M13 4v.01M9 21l2.5-6.5L9 12V9.5L12.5 8l2 3 3 1M14.5 21 13 16l-1.5-1.5L12.5 8M9 9.5 6.5 13" />
    </Icon>
  ),
  auto: (
    <Icon>
      <path d="M3 12h4l3-7 4 14 3-7h4" />
    </Icon>
  ),
  ar: (
    <Icon>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />
    </Icon>
  ),
  camera: (
    <Icon>
      <path d="M4 8h3.5L9 5.5h6L16.5 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM8.8 13.2a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 1 0-6.4 0" />
    </Icon>
  ),
};
