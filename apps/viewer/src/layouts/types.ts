// types.ts — what a layout is: a module that arranges the same pieces. App works everything out (data, actions,
// which elements the campus shows) and hands it over; the layout only decides what goes where. What it leaves
// to `more` is offered under the More button instead.
import type { ComponentType, ReactNode, Ref } from 'react';
import type { Preset, Room } from '@campus-nav/core';
import type { NavProps } from '../components/navParts';
import type { NoticesProps } from '../components/Notices';

export interface HomeProps extends NoticesProps {
  sheetRef: Ref<HTMLElement>;
  rooms: Room[];
  presets: Preset[];
  hereLabel: string | null; // the scanned sticker's place, or null if we don't know where you are
  favourites: string[];
  recents: string[];
  onPreset: (preset: Preset) => void;
  onToggleFavourite: (room: Room) => void;
  onScan: () => void;
  offlineReady: boolean; // the app and map work without a connection now
}

export interface DirectionsProps extends NavProps {
  sheetRef: Ref<HTMLElement>;
}

/** The floating pieces; each is null when there is nothing to show or the campus hides it. */
export interface MapPieces {
  more: ReactNode;
  floorChip: ReactNode;
  compass: ReactNode;
  threeD: ReactNode;
  gps: ReactNode;
  lost: ReactNode;
  view: ReactNode; // Overview, or Recenter once you panned away
  scaleBar: ReactNode;
  following: boolean;
  top: number; // free space from here…
  bottom: number; // …to the sheet (px from the bottom edge)
}

/** Things a layout may leave to the More sheet. */
export type MorePart = 'notices' | 'scan' | 'floors' | 'mode' | 'steps' | 'threeD' | 'gps' | 'lost' | 'overview';

export interface LayoutModule {
  more: ReadonlySet<MorePart>;
  Home: ComponentType<HomeProps>;
  Directions: ComponentType<DirectionsProps>;
  MapPieces: ComponentType<MapPieces>;
}
