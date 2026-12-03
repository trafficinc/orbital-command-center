import * as THREE from 'three';
import type { Track } from './types';
import type { LineGeometry } from 'three/addons/lines/LineGeometry.js';

export const EARTH_RADIUS = 6378.137;
export const earthVector = (xyz: number[]) => new THREE.Vector3(xyz[0], xyz[2], -xyz[1]).divideScalar(EARTH_RADIUS);
export function surfaceVector(lat: number, lon: number) {
  const phi = THREE.MathUtils.degToRad(lat), theta = THREE.MathUtils.degToRad(lon);
  return new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.sin(phi), -Math.cos(phi) * Math.sin(theta));
}

// Scale angular motion with height above the surface; retain the overview's familiar speed.
export function globeDragSpeed(cameraRadius: number) {
  return THREE.MathUtils.clamp((cameraRadius - 1) * 0.24, 0.012, 0.6);
}

export function markerStyle(distance: number, count: number) {
  const crowded = Math.min(1, Math.max(0, count - 1000) / 9000);
  return { pixels: THREE.MathUtils.clamp(7 - distance, 3, 5.5) - crowded * 0.7,
    opacity: 0.95 - crowded * 0.35 };
}

export function worldUnitsPerPixel(depth: number, fov: number, height: number) {
  return 2 * Math.max(0.01, depth) * Math.tan(THREE.MathUtils.degToRad(fov / 2)) / Math.max(1, height);
}

export function earthOccludes(point: THREE.Vector3, camera: THREE.Vector3) {
  const direction = point.clone().sub(camera), length = direction.length();
  if (length < 1e-9) return false;
  direction.divideScalar(length);
  const projection = -camera.dot(direction), discriminant = projection * projection - camera.lengthSq() + 1;
  return discriminant >= 0 && projection - Math.sqrt(discriminant) > 0 && projection - Math.sqrt(discriminant) < length - 0.005;
}

function planeRing(axis: THREE.Vector3, center: number, radius: number, samples = 128) {
  const normal = axis.clone().normalize();
  const x = new THREE.Vector3(Math.abs(normal.y) < 0.9 ? 0 : 1, Math.abs(normal.y) < 0.9 ? 1 : 0, 0).cross(normal).normalize();
  const y = normal.clone().cross(x);
  return Array.from({ length: samples + 1 }, (_, i) => normal.clone().multiplyScalar(center)
    .addScaledVector(x, radius * Math.cos(i / samples * Math.PI * 2))
    .addScaledVector(y, radius * Math.sin(i / samples * Math.PI * 2)));
}

export function footprintRing(position: THREE.Vector3) {
  const radius = position.length();
  if (!Number.isFinite(radius) || radius <= 1) return [];
  const center = 1 / radius;
  return planeRing(position, center, Math.sqrt(1 - center * center)).map(point => point.multiplyScalar(1.004));
}

export function observerHorizonRing(observer: THREE.Vector3, satelliteRadius: number, elevationM = 0) {
  const observerRadius = 1 + elevationM / (EARTH_RADIUS * 1000);
  if (!Number.isFinite(satelliteRadius) || satelliteRadius <= observerRadius) return [];
  return planeRing(observer, observerRadius, Math.sqrt(satelliteRadius * satelliteRadius - observerRadius * observerRadius));
}

type Path = { positions: number[]; colors: number[] };
export function updateOrbitGeometry(geometry: LineGeometry, path: Path) {
  const segments = path.positions.length / 3 - 1;
  if (segments < 1) return;
  const starts = geometry.getAttribute('instanceStart'), ends = geometry.getAttribute('instanceEnd');
  const startColors = geometry.getAttribute('instanceColorStart'), endColors = geometry.getAttribute('instanceColorEnd');
  if (!starts || starts.count !== segments || !startColors) {
    geometry.dispose();
    geometry.setPositions(path.positions); geometry.setColors(path.colors);
    return;
  }
  for (let i = 0; i < segments; i++) {
    starts.setXYZ(i, ...path.positions.slice(i * 3, i * 3 + 3) as [number, number, number]);
    ends.setXYZ(i, ...path.positions.slice(i * 3 + 3, i * 3 + 6) as [number, number, number]);
    startColors.setXYZ(i, ...path.colors.slice(i * 3, i * 3 + 3) as [number, number, number]);
    endColors.setXYZ(i, ...path.colors.slice(i * 3 + 3, i * 3 + 6) as [number, number, number]);
  }
  starts.needsUpdate = startColors.needsUpdate = true;
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
}

export function splitOrbit(track: Track, now: number) {
  const past: Path = { positions: [], colors: [] }, future: Path = { positions: [], colors: [] };
  const times = track.timestamps.map(Date.parse);
  const vectors = track.ecef_km.map(earthVector);
  const color = (index: number) => new THREE.Color(track.sunlit?.[index] === false ? '#8494ad' : '#ef87c6').toArray();
  for (let i = 0; i < vectors.length; i++) {
    const path = times[i] <= now ? past : future;
    path.positions.push(...vectors[i].toArray()); path.colors.push(...color(i));
    if (i + 1 < vectors.length && times[i] <= now && times[i + 1] > now) {
      const boundary = vectors[i].clone().lerp(vectors[i + 1], (now - times[i]) / (times[i + 1] - times[i])).toArray();
      past.positions.push(...boundary); past.colors.push(...color(i));
      future.positions.push(...boundary); future.colors.push(...color(i + 1));
    }
  }
  const arrows = [];
  const start = times.findIndex(time => time > now);
  if (start >= 0) {
    const stride = Math.max(1, Math.ceil((vectors.length - start) / 6));
    for (let i = Math.max(1, start); i < vectors.length; i += stride) {
      const direction = vectors[i].clone().sub(vectors[i - 1]);
      if (direction.lengthSq() > 1e-12) arrows.push({ position: vectors[i], direction: direction.normalize() });
    }
  }
  return { past, future, arrows: arrows.slice(0, 6), covered: now >= times[0] && now <= times.at(-1)! };
}

export function geographicSegments(data: unknown, radius = 1.004) {
  const collection = data as { type?: string; features?: { geometry?: { type?: string; coordinates?: unknown } }[] };
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('Invalid geographic collection');
  const positions: number[] = [];
  for (const feature of collection.features) {
    const geometry = feature.geometry;
    const lines = geometry?.type === 'LineString' ? [geometry.coordinates] : geometry?.type === 'MultiLineString' ? geometry.coordinates : [];
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (!Array.isArray(line)) continue;
      const points = line.map((coordinate: unknown) => {
        if (!Array.isArray(coordinate) || coordinate.length < 2 || !coordinate.slice(0, 2).every(Number.isFinite) ||
          Math.abs(coordinate[0]) > 180 || Math.abs(coordinate[1]) > 90) throw new Error('Invalid geographic coordinate');
        return surfaceVector(coordinate[1], coordinate[0]);
      });
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], steps = Math.max(1, Math.ceil(a.angleTo(b) / 0.01));
        const rotation = new THREE.Quaternion().setFromUnitVectors(a, b);
        const pointAt = (fraction: number) => a.clone().applyQuaternion(new THREE.Quaternion().slerp(rotation, fraction)).multiplyScalar(radius);
        for (let j = 0; j < steps; j++) positions.push(...pointAt(j / steps).toArray(), ...pointAt((j + 1) / steps).toArray());
      }
    }
  }
  return positions;
}

export const GLOBE_CITIES = [
  { name: 'New York', lat: 40.713, lon: -74.006 }, { name: 'London', lat: 51.507, lon: -0.128 },
  { name: 'Tokyo', lat: 35.676, lon: 139.65 }, { name: 'Sydney', lat: -33.869, lon: 151.209 },
  { name: 'Cape Town', lat: -33.925, lon: 18.424 }, { name: 'Cairo', lat: 30.044, lon: 31.236 },
  { name: 'Singapore', lat: 1.352, lon: 103.82 }, { name: 'Delhi', lat: 28.614, lon: 77.209 },
  { name: 'Los Angeles', lat: 34.052, lon: -118.244 }, { name: 'Sao Paulo', lat: -23.551, lon: -46.633 },
  { name: 'Mexico City', lat: 19.433, lon: -99.133 }, { name: 'Paris', lat: 48.857, lon: 2.352 },
];

// Partition static lines so close-up views do not submit the entire world's geometry.
export function geographicChunks(positions: number[], degrees = 15) {
  const chunks = new Map<string, number[]>();
  for (let i = 0; i < positions.length; i += 6) {
    const midpoint = new THREE.Vector3(positions[i] + positions[i + 3], positions[i + 1] + positions[i + 4], positions[i + 2] + positions[i + 5]).normalize();
    const lat = THREE.MathUtils.radToDeg(Math.asin(midpoint.y)), lon = THREE.MathUtils.radToDeg(Math.atan2(-midpoint.z, midpoint.x));
    const key = `${Math.floor((lon + 180) / degrees)}:${Math.floor((lat + 90) / degrees)}`;
    const chunk = chunks.get(key) || []; chunk.push(...positions.slice(i, i + 6)); chunks.set(key, chunk);
  }
  return [...chunks.values()];
}
