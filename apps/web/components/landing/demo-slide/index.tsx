import type { ComponentType } from 'react';
import type { StagePalette } from '../stage-light';
import { Edge } from './edge';
import { Editorial } from './editorial';
import { Metrics } from './metrics';
import { Orbits } from './orbits';
import { Poster } from './poster';

export type DemoSlide = {
  id: string;
  label: string;
  // The two colors the stage light takes on while this slide is up.
  palette: StagePalette;
  Page: ComponentType;
};

export const demoSlides: DemoSlide[] = [
  { id: 'editorial', label: 'Annual review', palette: ['#fe5226', '#ffae6e'], Page: Editorial },
  { id: 'orbits', label: 'Lecture', palette: ['#ffb347', '#5b7cff'], Page: Orbits },
  { id: 'metrics', label: 'Business review', palette: ['#2f5bff', '#7fc4ff'], Page: Metrics },
  { id: 'edge', label: 'Tech talk', palette: ['#2fe89a', '#b8f04a'], Page: Edge },
  { id: 'poster', label: 'Event poster', palette: ['#ff2d87', '#8a4bff'], Page: Poster },
];
