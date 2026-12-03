import * as THREE from 'three';
import { earthOccludes } from './globe-visuals';
import { boxesOverlap } from './map-labels';
import type { LabelBox } from './map-labels';

export type ClusterPoint = { index: number; position: THREE.Vector3 };
export type SatelliteCluster = LabelBox & { key: string; indices: number[]; target: THREE.Vector3 };

export function clusterCellSize(cameraRadius: number, width: number, height: number) {
  const transition = THREE.MathUtils.smoothstep(cameraRadius, 2.6, 4.3);
  const size = Math.max(72, Math.sqrt(width * height / 60)) * transition;
  return size >= 16 ? size : 0;
}

// Group only visible markers in screen space. A group says nothing about physical proximity.
export function satelliteClusters(points: ClusterPoint[], camera: THREE.PerspectiveCamera, width: number, height: number,
  selectedIndex: number, occupied: LabelBox[] = []): SatelliteCluster[] {
  const cell = clusterCellSize(camera.position.length(), width, height);
  if (!cell) return [];
  camera.updateMatrixWorld();
  const bins = new Map<string, { points: ClusterPoint[]; x: number; y: number }>();
  for (const point of points) {
    if (point.index === selectedIndex || earthOccludes(point.position, camera.position)) continue;
    const screen = point.position.clone().project(camera);
    if (![screen.x, screen.y, screen.z].every(Number.isFinite) || screen.z < -1 || screen.z > 1 || Math.abs(screen.x) > 1 || Math.abs(screen.y) > 1) continue;
    const x = (screen.x + 1) * width / 2, y = (1 - screen.y) * height / 2;
    const key = `${Math.floor(x / cell)}:${Math.floor(y / cell)}`;
    const bin = bins.get(key) || { points: [], x: 0, y: 0 };
    bin.points.push(point); bin.x += x; bin.y += y; bins.set(key, bin);
  }
  const clusters: SatelliteCluster[] = [];
  for (const [key, bin] of bins) {
    if (bin.points.length < 3) continue;
    const x = bin.x / bin.points.length, y = bin.y / bin.points.length;
    const diameter = bin.points.length >= 100 ? 40 : 34;
    const box = { x: x - diameter / 2, y: y - diameter / 2, width: diameter, height: diameter };
    if (box.x < 0 || box.y < 0 || box.x + diameter > width || box.y + diameter > height ||
      occupied.some(rect => boxesOverlap(box, rect, 3)) || clusters.some(cluster => boxesOverlap(box, cluster, 3))) continue;
    let representative = bin.points[0], nearest = Infinity;
    for (const point of bin.points) {
      const screen = point.position.clone().project(camera);
      const distance = Math.hypot((screen.x + 1) * width / 2 - x, (1 - screen.y) * height / 2 - y);
      if (distance < nearest) { representative = point; nearest = distance; }
    }
    clusters.push({ ...box, key, indices: bin.points.map(point => point.index), target: representative.position.clone() });
  }
  return clusters;
}
