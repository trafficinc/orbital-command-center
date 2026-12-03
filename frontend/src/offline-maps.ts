import * as THREE from 'three';
import { configureEarthTexture } from './earth-textures';
import { EARTH_RADIUS, surfaceVector } from './globe-visuals';

export const MAP_ROOT = '/assets/maps/';
export type MapTile = { id: string; bounds: [number, number, number, number]; image: string;
  width: number; level: number; terrain?: string };
export type MapManifest = { version: 1; imagery_date: string; imagery_source: string;
  imagery_url: string; terrain_source: string | null; regions: string[]; tiles: MapTile[] };
export type TerrainGrid = { size: number; heights_m: number[] };
const filename = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]+\.(jpg|png|json)$/.test(value);

export function parseMapManifest(value: unknown): MapManifest {
  const data = value as MapManifest & { projection?: string };
  if (!data || data.version !== 1 || data.projection !== 'EPSG:4326' || !Array.isArray(data.tiles) || data.tiles.length > 2000 ||
    typeof data.imagery_source !== 'string' || typeof data.imagery_date !== 'string' ||
    !Array.isArray(data.regions) || !data.regions.every(region => typeof region === 'string')) throw new Error('Invalid offline map manifest');
  const ids = new Set<string>();
  for (const tile of data.tiles) {
    if (!tile || typeof tile.id !== 'string' || ids.has(tile.id) || !filename(tile.image) ||
      (tile.terrain !== undefined && !filename(tile.terrain)) || !Number.isInteger(tile.width) || tile.width < 16 || tile.width > 4096 ||
      !Number.isInteger(tile.level) || tile.level < 0 || tile.level > 8 || !Array.isArray(tile.bounds) || tile.bounds.length !== 4 ||
      !tile.bounds.every(Number.isFinite)) throw new Error('Invalid offline map tile');
    const [west, south, east, north] = tile.bounds;
    if (west < -180 || east > 180 || south < -90 || north > 90 || west >= east || south >= north || east - west > 45 || north - south > 45) {
      throw new Error('Invalid offline tile bounds');
    }
    ids.add(tile.id);
  }
  return data;
}

export function parseTerrain(value: unknown): TerrainGrid {
  const data = value as TerrainGrid;
  if (!data || !Number.isInteger(data.size) || data.size < 2 || data.size > 65 ||
    !Array.isArray(data.heights_m) || data.heights_m.length !== data.size * data.size ||
    !data.heights_m.every(height => Number.isFinite(height) && height >= -12000 && height <= 10000)) throw new Error('Invalid terrain grid');
  return data;
}

export function tileGeometry(tile: MapTile, terrain: TerrainGrid | null, relief: boolean) {
  const [west, south, east, north] = tile.bounds;
  const segments = terrain ? terrain.size - 1 : 32;
  const geometry = new THREE.SphereGeometry(1, segments, segments,
    THREE.MathUtils.degToRad(west + 180), THREE.MathUtils.degToRad(east - west),
    THREE.MathUtils.degToRad(90 - north), THREE.MathUtils.degToRad(north - south));
  const uv = geometry.getAttribute('uv'), positions = geometry.getAttribute('position');
  const local = new Float32Array(uv.array);
  for (let j = 0; j <= segments; j++) for (let i = 0; i <= segments; i++) {
    const index = j * (segments + 1) + i;
    // Explicit UVs avoid SphereGeometry's special pole offsets and keep adjacent images aligned.
    const lat = north - (north - south) * j / segments, lon = west + (east - west) * i / segments;
    uv.setXY(index, (lon + 180) / 360, (lat + 90) / 180);
    local[index * 2] = i / segments; local[index * 2 + 1] = 1 - j / segments;
    // Feather displacement at pack edges; ocean depths never pull the overlay below the base globe.
    const edge = Math.min(i, j, segments - i, segments - j) / 2;
    const height = relief && terrain ? Math.max(0, terrain.heights_m[index]) * Math.min(1, edge) : 0;
    const point = surfaceVector(lat, lon).multiplyScalar(1.00002 + tile.level * 0.00001 + height / (EARTH_RADIUS * 1000));
    positions.setXYZ(index, point.x, point.y, point.z);
  }
  geometry.setAttribute('localUv', new THREE.BufferAttribute(local, 2));
  geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  return geometry;
}

export function mapCandidates(tiles: MapTile[], camera: THREE.PerspectiveCamera, limit: number, maxTextureSize: number) {
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const distance = camera.position.length(), direction = camera.position.clone().normalize();
  return tiles.filter(tile => {
    if (tile.width > maxTextureSize || (tile.level > 0 && distance > 1.65)) return false;
    const [west, south, east, north] = tile.bounds;
    const center = surfaceVector((south + north) / 2, (west + east) / 2);
    const radius = Math.max(...[[south, west], [south, east], [north, west], [north, east]].map(([lat, lon]) => center.distanceTo(surfaceVector(lat, lon)))) + 0.003;
    return center.dot(direction) + radius > 1 / distance && frustum.intersectsSphere(new THREE.Sphere(center, radius));
  }).map(tile => ({ tile, distance: camera.position.distanceToSquared(surfaceVector((tile.bounds[1] + tile.bounds[3]) / 2, (tile.bounds[0] + tile.bounds[2]) / 2)) }))
    .sort((a, b) => b.tile.level - a.tile.level || a.distance - b.distance)
    .slice(0, limit).map(item => item.tile);
}

type Loaded = { tile: MapTile; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; texture: THREE.Texture; terrain: TerrainGrid | null };
export class OfflineMapLayer {
  readonly group = new THREE.Group();
  private loaded = new Map<string, Loaded>();
  private failed = new Set<string>();
  private pending = new Set<string>();
  private wanted = new Set<string>();
  private disposed = false;
  private relief = false;
  private sequence = 0;
  private abort = new AbortController();

  constructor(private manifest: MapManifest, private base: THREE.ShaderMaterial, private anisotropy: number,
    private maxTextureSize: number, private load: (path: string) => Promise<THREE.Texture>,
    private getTerrain: (path: string, signal: AbortSignal) => Promise<TerrainGrid>) {}

  update(camera: THREE.PerspectiveCamera, quality: string, enabled: boolean, relief: boolean) {
    if (this.disposed) return;
    const active = enabled && quality !== 'low' && camera.position.length() < 2.4;
    this.group.visible = active;
    const candidates = active ? mapCandidates(this.manifest.tiles, camera, quality === 'high' ? 12 : 8, this.maxTextureSize) : [];
    this.wanted = new Set(candidates.map(tile => tile.id));
    // Evict before starting new loads; GPU memory stays bounded to the visible budget plus two in-flight images.
    for (const [id, item] of this.loaded) if (!this.wanted.has(id)) { this.release(item); this.loaded.delete(id); }
    if (this.relief !== relief) {
      this.relief = relief;
      for (const item of this.loaded.values()) {
        item.mesh.geometry.dispose(); item.mesh.geometry = tileGeometry(item.tile, item.terrain, relief);
        item.mesh.material.uniforms.terrainStrength.value = relief && item.terrain ? 1 : 0;
      }
    }
    for (const tile of candidates) {
      if (this.pending.size >= 2) break;
      if (this.loaded.has(tile.id) || this.pending.has(tile.id) || this.failed.has(tile.id)) continue;
      this.pending.add(tile.id);
      const sequence = this.sequence;
      const terrain = tile.terrain ? this.getTerrain(MAP_ROOT + tile.terrain, this.abort.signal).catch(() => null) : Promise.resolve(null);
      Promise.allSettled([this.load(MAP_ROOT + tile.image), terrain]).then(results => {
        this.pending.delete(tile.id);
        const image = results[0], elevation = results[1];
        if (image.status === 'rejected') { this.failed.add(tile.id); return; }
        const texture = image.value;
        if (this.disposed || sequence !== this.sequence || !this.wanted.has(tile.id)) { texture.dispose(); return; }
        configureEarthTexture(texture, this.anisotropy); texture.wrapS = THREE.ClampToEdgeWrapping;
        const grid = elevation.status === 'fulfilled' ? elevation.value : null;
        const material = new THREE.ShaderMaterial({ vertexShader: this.base.vertexShader, fragmentShader: this.base.fragmentShader,
          uniforms: { ...this.base.uniforms, tileMap: { value: texture }, tileLayer: { value: 1 },
            terrainStrength: { value: this.relief && grid ? 1 : 0 } },
          polygonOffset: true, polygonOffsetFactor: -1 - tile.level, polygonOffsetUnits: -1 });
        const mesh = new THREE.Mesh(tileGeometry(tile, grid, this.relief), material);
        mesh.renderOrder = tile.level + 1;
        this.group.add(mesh); this.loaded.set(tile.id, { tile, texture, terrain: grid, mesh });
      });
    }
  }

  get stats() {
    return { loaded: this.loaded.size, regional: [...this.loaded.values()].filter(item => item.tile.level > 0).length,
      terrain: [...this.loaded.values()].filter(item => item.terrain && this.relief).length,
      pending: this.pending.size, failed: this.failed.size,
      ready: this.pending.size === 0 && [...this.wanted].every(id => this.loaded.has(id) || this.failed.has(id)) };
  }
  private release(item: Loaded) { this.group.remove(item.mesh); item.mesh.geometry.dispose(); item.mesh.material.dispose(); item.texture.dispose(); }
  dispose() { this.disposed = true; this.sequence++; this.abort.abort(); this.wanted.clear(); for (const item of this.loaded.values()) this.release(item); this.loaded.clear(); }
}
