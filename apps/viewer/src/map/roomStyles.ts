// roomStyles.ts — soft colours for each room type (fill + a slightly darker outline).
import type { RoomType } from '@campus-nav/core';

export const roomColours: Record<RoomType, { fill: string; stroke: string }> = {
  classroom: { fill: '#dbeafe', stroke: '#93c5fd' }, // soft blue
  lab: { fill: '#ede9fe', stroke: '#c4b5fd' }, // soft violet
  office: { fill: '#fef3c7', stroke: '#fcd34d' }, // soft amber
  restroom: { fill: '#ccfbf1', stroke: '#5eead4' }, // soft teal
  canteen: { fill: '#ffedd5', stroke: '#fdba74' }, // soft orange
  library: { fill: '#dcfce7', stroke: '#86efac' }, // soft green
  hall: { fill: '#fce7f3', stroke: '#f9a8d4' }, // soft pink
  stairs: { fill: '#e5e7eb', stroke: '#9ca3af' }, // grey
  elevator: { fill: '#e5e7eb', stroke: '#9ca3af' }, // grey
  entrance: { fill: '#d1fae5', stroke: '#6ee7b7' }, // mint
  other: { fill: '#f1f5f9', stroke: '#cbd5e1' }, // very light slate
};
