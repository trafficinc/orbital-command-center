import * as THREE from 'three';

type Tier = 0 | 1 | 2;
type Pair = { day: THREE.Texture; night: THREE.Texture };
export const EARTH_TEXTURES = {
  1: { day: '/assets/earth-day-4k.jpg', night: '/assets/earth-night-2k.jpg', width: 4096 },
  2: { day: '/assets/earth-day-8k.jpg', night: '/assets/earth-night-4k.jpg', width: 8192 },
} as const;

export function earthDetailLimit(quality: string, maxTextureSize: number): Tier {
  if (quality === 'low' || maxTextureSize < 4096) return 0;
  return quality === 'high' && maxTextureSize >= 8192 ? 2 : 1;
}

export function earthPixelRatio(quality: string, deviceRatio: number) {
  return Math.min(deviceRatio, quality === 'high' ? 2.5 : quality === 'low' ? 1 : 2);
}

export function configureEarthTexture(texture: THREE.Texture, maxAnisotropy: number) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(16, maxAnisotropy);
}

// Keep only one detail pair; in-flight loads are settled and disposed before another starts.
export class EarthDetailTextures {
  private tier: Tier = 0;
  private pair: Pair | null = null;
  private limit: Tier = 0;
  private pending = false;
  private disposed = false;
  private failed = new Set<Tier>();

  constructor(private base: Pair, private maxTextureSize: number, private maxAnisotropy: number,
    private load: (url: string) => Promise<THREE.Texture>,
    private apply: (pair: Pair, width: number) => void) {}

  update(quality: string, cameraDistance: number) {
    if (this.disposed) return;
    this.limit = earthDetailLimit(quality, this.maxTextureSize);
    if (this.tier > this.limit) this.reset();
    if (cameraDistance > 2.8 || this.pending) return;
    let wanted = this.limit;
    while (wanted > 0 && this.failed.has(wanted)) wanted = (wanted - 1) as Tier;
    if (!wanted || wanted <= this.tier) return;
    this.reset();
    this.pending = true;
    const tier = wanted as 1 | 2, paths = EARTH_TEXTURES[tier];
    Promise.allSettled([this.load(paths.day), this.load(paths.night)]).then(results => {
      this.pending = false;
      const textures = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      if (textures.length !== 2 || this.disposed || tier > this.limit) {
        textures.forEach(texture => texture.dispose());
        if (textures.length !== 2) this.failed.add(tier);
        return;
      }
      textures.forEach(texture => configureEarthTexture(texture, this.maxAnisotropy));
      this.pair = { day: textures[0], night: textures[1] };
      this.tier = tier;
      this.apply(this.pair, paths.width);
    });
  }

  private reset() {
    if (!this.pair) return;
    this.apply(this.base, 2048);
    this.pair.day.dispose(); this.pair.night.dispose();
    this.pair = null; this.tier = 0;
  }

  dispose() { this.disposed = true; this.reset(); }
}
