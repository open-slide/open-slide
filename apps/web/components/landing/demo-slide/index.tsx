import type { ComponentType } from 'react';
import { Edge } from './edge';
import { Editorial } from './editorial';
import { Metrics } from './metrics';
import { Orbits } from './orbits';
import { Poster } from './poster';

export type DemoSlide = {
  id: string;
  label: string;
  Page: ComponentType;
};

export const demoSlides: DemoSlide[] = [
  { id: 'editorial', label: 'Annual review', Page: Editorial },
  { id: 'orbits', label: 'Lecture', Page: Orbits },
  { id: 'metrics', label: 'Business review', Page: Metrics },
  { id: 'edge', label: 'Tech talk', Page: Edge },
  { id: 'poster', label: 'Event poster', Page: Poster },
];
