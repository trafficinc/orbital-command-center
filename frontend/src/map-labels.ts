import * as THREE from 'three';
import type { Preferences } from './types';
import { surfaceVector } from './globe-visuals';

export const DEFAULT_MAP_CONTRAST = 0.5;
export function mapContrast(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : DEFAULT_MAP_CONTRAST;
}
export function mapLayers(preferences: Partial<Preferences>) {
  // Honor the old combined preference until a layer has explicitly been changed.
  return { countryBorders: preferences.countryBorders ?? preferences.geography ?? false,
    coastlines: preferences.coastlines ?? preferences.geography ?? false,
    cityNames: preferences.cityNames ?? preferences.geography ?? false,
    countryNames: preferences.countryNames ?? false };
}
export const MAP_CONTRAST_GLSL = `
  uniform float mapContrast;
  vec3 mapSurface(vec3 color) {
    if(mapContrast<=0.0) return color;
    vec3 display=pow(max(color,vec3(0.0)),vec3(1.0/2.2));
    float luma=dot(display,vec3(0.2126,0.7152,0.0722));
    vec3 vivid=mix(vec3(luma),display,1.0+0.12*mapContrast);
    vec3 contrast=vivid+(vivid-0.5)*mapContrast*0.2*4.0*vivid*(1.0-vivid);
    return pow(clamp(contrast,0.0,1.0),vec3(2.2));
  }
`;
export type CountryLabel = { id: string; name: string; lat: number; lon: number; rank: number; min_zoom: number };
export type LabelBox = { x: number; y: number; width: number; height: number };
export type CountryPlacement = LabelBox & { id: string; fontSize: number };

export function parseCountryLabels(value: unknown): CountryLabel[] {
  const data = value as { version?: number; labels?: CountryLabel[] };
  if (data?.version !== 1 || !Array.isArray(data.labels) || data.labels.length > 500) throw new Error('Invalid country labels');
  const ids = new Set<string>();
  for (const label of data.labels) {
    if (!label || typeof label.id !== 'string' || ids.has(label.id) || typeof label.name !== 'string' ||
      !label.name.trim() || label.name.length > 100 || !Number.isFinite(label.lat) || Math.abs(label.lat) > 90 ||
      !Number.isFinite(label.lon) || Math.abs(label.lon) > 180 || !Number.isFinite(label.rank) || label.rank < 0 || label.rank > 10 ||
      !Number.isFinite(label.min_zoom) || label.min_zoom < 0 || label.min_zoom > 12) throw new Error('Invalid country label');
    ids.add(label.id);
  }
  return data.labels;
}

export function boxesOverlap(a: LabelBox, b: LabelBox, gap = 7) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}
export function countryPlacements(labels: CountryLabel[], camera: THREE.PerspectiveCamera, width: number, height: number,
  occupied: LabelBox[], measure: (name: string, fontSize: number) => number): CountryPlacement[] {
  if (width < 100 || height < 100) return [];
  camera.updateMatrixWorld();
  const distance = camera.position.length(), direction = camera.position.clone().normalize();
  const zoom = Math.log2(16 / Math.max(0.06, distance - 1));
  const candidates = labels.filter(label => label.min_zoom <= zoom).map(label => {
    const position = surfaceVector(label.lat, label.lon), facing = position.dot(direction);
    const screen = position.clone().multiplyScalar(1.002).project(camera);
    const fontSize = width < 600 ? 12 : label.rank <= 2 ? 15 : 13;
    const text = label.name.toLocaleUpperCase('en');
    const box = { x: (screen.x + 1) * width / 2, y: (1 - screen.y) * height / 2,
      width: Math.ceil(measure(text, fontSize) + Math.max(0, text.length - 1) * fontSize * 0.06) + 12, height: fontSize + 6 };
    box.x -= box.width / 2; box.y -= box.height / 2;
    return { label, facing, screen, fontSize, box };
  }).filter(item => item.facing > 1 / distance + 0.025 && item.screen.z >= -1 && item.screen.z <= 1 &&
    item.box.x >= 10 && item.box.y >= 10 && item.box.x + item.box.width <= width - 10 && item.box.y + item.box.height <= height - 10)
    .sort((a, b) => a.label.rank - b.label.rank || b.facing - a.facing || a.label.id.localeCompare(b.label.id));
  const placements: CountryPlacement[] = [], taken = [...occupied];
  for (const item of candidates) {
    if (taken.some(box => boxesOverlap(item.box, box))) continue;
    placements.push({ ...item.box, id: item.label.id, fontSize: item.fontSize }); taken.push(item.box);
    if (placements.length >= (width < 600 ? 10 : 24)) break;
  }
  return placements;
}

export function borderAppearance(cameraRadius: number, coastline = false) {
  const detail = 1 - THREE.MathUtils.smoothstep(cameraRadius, 1.6, 4.3);
  return { width: (coastline ? 0.65 : 0.75) + detail * (coastline ? 0.4 : 0.65),
    opacity: 0.3 + detail * 0.58, outlineWidth: 1.9 + detail * 1.2, outlineOpacity: 0.2 + detail * 0.45 };
}
