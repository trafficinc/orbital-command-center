import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { MutableRefObject } from 'react';
import type { ExactReading, Observer, Preferences, Satellite, Snapshot, Track } from './types';
import { exactAtClock, objectBracket, samplePosition, sampleSun, snapshotCovers } from './orbital-math';
import { configureEarthTexture, EarthDetailTextures, earthPixelRatio } from './earth-textures';

const EARTH_RADIUS = 6378.137;
const toVector = (xyz: number[]) => new THREE.Vector3(xyz[0], xyz[2], -xyz[1]).divideScalar(EARTH_RADIUS);
const surfaceVector = (lat: number, lon: number) => {
  const phi = THREE.MathUtils.degToRad(lat), theta = THREE.MathUtils.degToRad(lon);
  return new THREE.Vector3(Math.cos(phi) * Math.cos(theta), Math.sin(phi), -Math.cos(phi) * Math.sin(theta));
};

type Props = {
  clock: MutableRefObject<number>; snapshot: Snapshot | null; satellites: Satellite[];
  groupColors: Record<string, string>;
  reading: ExactReading | null; playing: boolean; revision?: string;
  selected: string; track: Track | null; observer: Observer; preferences: Preferences;
  focusToken: number; resetToken: number; zoom: { token: number; direction: number };
  pickingLocation: boolean; onSelect: (id: string) => void;
  onPickLocation: (lat: number, lon: number) => void; onFps: (fps: number) => void;
};

export function Globe(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState('');
  const [assetsLoaded, setAssetsLoaded] = useState(false);

  useEffect(() => {
    if (!host.current) return;
    const container = host.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      setError('WebGL is unavailable. Satellite telemetry and pass forecasts remain available.');
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-label', 'Interactive Earth and satellite orbits');
    renderer.domElement.setAttribute('role', 'img');
    renderer.domElement.dataset.testid = 'globe-canvas';
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 150);
    const initial = new THREE.Vector3(2.6, 1.3, 3.0);
    camera.position.copy(initial);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 1.55;
    controls.maxDistance = 36;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.65;

    let disposed = false, baseReady = false, baseFailed = false;
    const manager = new THREE.LoadingManager(() => { if (!disposed && !baseFailed) { baseReady = true; setAssetsLoaded(true); } });
    manager.onError = () => { baseFailed = true; if (!disposed) setError('Earth texture could not be loaded.'); };
    const loader = new THREE.TextureLoader(manager);
    const onBaseLoad = (texture: THREE.Texture) => { if (disposed) texture.dispose(); };
    const day = loader.load('/assets/earth-day.jpg', onBaseLoad), night = loader.load('/assets/earth-night-2k.jpg', onBaseLoad);
    configureEarthTexture(day, renderer.capabilities.getMaxAnisotropy());
    configureEarthTexture(night, renderer.capabilities.getMaxAnisotropy());
    const earthMaterial = new THREE.ShaderMaterial({
      uniforms: { dayMap: { value: day }, nightMap: { value: night },
        sunDirection: { value: new THREE.Vector3(1, 0.3, 1).normalize() }, lighting: { value: 1 } },
      vertexShader: `varying vec2 vUv; varying vec3 vNormal;
        void main(){ vUv=uv; vNormal=normalize(mat3(modelMatrix)*normal);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform sampler2D dayMap; uniform sampler2D nightMap;
        uniform vec3 sunDirection; uniform float lighting; varying vec2 vUv; varying vec3 vNormal;
        void main(){ vec3 day=texture2D(dayMap,vUv).rgb; vec3 night=texture2D(nightMap,vUv).rgb;
          float facing=dot(normalize(vNormal),sunDirection);
          float light=smoothstep(-0.12,0.2,facing);
          vec3 surface=mix(day*0.06+night*1.5,day*(0.62+0.38*max(facing,0.0)),light);
          gl_FragColor=vec4(mix(day,surface,lighting),1.0);
          #include <colorspace_fragment>
        }`,
    });
    const detailLoader = new THREE.TextureLoader();
    container.dataset.earthTextureWidth = '2048';
    const earthDetails = new EarthDetailTextures({ day, night }, renderer.capabilities.maxTextureSize,
      renderer.capabilities.getMaxAnisotropy(), url => detailLoader.loadAsync(url), (pair, width) => {
        earthMaterial.uniforms.dayMap.value = pair.day;
        earthMaterial.uniforms.nightMap.value = pair.night;
        container.dataset.earthTextureWidth = String(width);
      });
    const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), earthMaterial);
    scene.add(earth);
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.018, 64, 48), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.BackSide,
      vertexShader: `varying vec3 vNormal; varying vec3 vView;
        void main(){vec4 world=modelMatrix*vec4(position,1.0);vNormal=normalize(mat3(modelMatrix)*normal);
          vView=normalize(cameraPosition-world.xyz);gl_Position=projectionMatrix*viewMatrix*world;}`,
      fragmentShader: `varying vec3 vNormal;varying vec3 vView;
        void main(){float rim=pow(max(0.0,1.0-abs(dot(normalize(vNormal),normalize(vView)))),3.0);
          gl_FragColor=vec4(0.25,0.58,0.85,rim*0.3);}`,
    }));
    scene.add(atmosphere);

    const gridVertices: number[] = [];
    for (let lat = -75; lat <= 75; lat += 15) {
      for (let lon = -180; lon < 180; lon += 3) {
        gridVertices.push(...surfaceVector(lat, lon).multiplyScalar(1.003).toArray(),
          ...surfaceVector(lat, lon + 3).multiplyScalar(1.003).toArray());
      }
    }
    for (let lon = -180; lon < 180; lon += 30) {
      for (let lat = -90; lat < 90; lat += 3) {
        gridVertices.push(...surfaceVector(lat, lon).multiplyScalar(1.003).toArray(),
          ...surfaceVector(lat + 3, lon).multiplyScalar(1.003).toArray());
      }
    }
    const grid = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',
      new THREE.Float32BufferAttribute(gridVertices, 3)), new THREE.LineBasicMaterial({ color: '#c2d9e1', transparent: true, opacity: 0.16 }));
    scene.add(grid);

    const pointGeometry = new THREE.BufferGeometry();
    const pointMaterial = new THREE.ShaderMaterial({
      uniforms: { simulationSeconds: { value: 0 }, pointSize: { value: 4 }, selectedIndex: { value: -1 } },
      vertexColors: true,
      vertexShader: `attribute vec3 nextPosition; attribute float sampleStartSeconds;
        attribute float sampleEndSeconds; attribute float objectIndex;
        uniform float simulationSeconds; uniform float pointSize; uniform float selectedIndex;
        varying vec3 vColor; varying float vSelected;
        void main(){vColor=color;gl_PointSize=pointSize;vSelected=abs(objectIndex-selectedIndex)<0.5?1.0:0.0;
          float fraction=clamp((simulationSeconds-sampleStartSeconds)/(sampleEndSeconds-sampleStartSeconds),0.0,1.0);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(mix(position,nextPosition,fraction),1.0);}`,
      fragmentShader: `varying vec3 vColor; varying float vSelected;
        void main(){if(vSelected>0.5||length(gl_PointCoord-vec2(0.5))>0.5)discard;
          gl_FragColor=vec4(vColor,1.0);
          #include <colorspace_fragment>
        }`,
    });
    const points = new THREE.Points(pointGeometry, pointMaterial);
    points.frustumCulled = false;
    scene.add(points);
    const selectedMarker = new THREE.Mesh(new THREE.SphereGeometry(0.014, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#7effee' }));
    const selectedHalo = new THREE.Mesh(new THREE.RingGeometry(0.022, 0.025, 48),
      new THREE.MeshBasicMaterial({ color: '#7effee', side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
    scene.add(selectedMarker, selectedHalo);
    const observerMarker = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#edbd71' }));
    scene.add(observerMarker);
    const observerRing = new THREE.Mesh(new THREE.RingGeometry(0.023, 0.025, 48),
      new THREE.MeshBasicMaterial({ color: '#edbd71', side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));
    scene.add(observerRing);

    const lineGeometry = new LineGeometry();
    const lineMaterial = new LineMaterial({ color: '#ffffff', vertexColors: true, linewidth: 1.6, transparent: true, opacity: 0.8 });
    const orbit = new Line2(lineGeometry, lineMaterial);
    orbit.frustumCulled = false;
    orbit.visible = false;
    scene.add(orbit);
    const raycaster = new THREE.Raycaster();
    raycaster.params.Points.threshold = 0.025;
    const pointer = new THREE.Vector2();
    let down = { x: 0, y: 0 };
    let focusTarget: THREE.Vector3 | null = null;
    let activePoints: Snapshot['objects'] = [];
    let sampleIndices: number[] = [];
    let previousSnapshot: Snapshot | null = null;
    let previousSatellites: Satellite[] | null = null;
    let previousColors: Record<string, string> | null = null;
    let previousTrack: Track | null = null;
    let lastFocus = 0, lastReset = 0, lastZoom = 0;
    let lastQuality = '';
    let count = 0, fpsStart = performance.now(), lastFrame = performance.now();
    let previousFitDistance = 0;
    const fitDistance = () => {
      const halfVertical = THREE.MathUtils.degToRad(camera.fov / 2);
      const halfHorizontal = Math.atan(Math.tan(halfVertical) * camera.aspect);
      return Math.max(initial.length(), 1 / Math.sin(Math.min(halfVertical, halfHorizontal) * 0.8));
    };

    const resize = () => {
      const width = container.clientWidth, height = container.clientHeight;
      renderer.setSize(width, height);
      camera.aspect = width / Math.max(height, 1); camera.updateProjectionMatrix();
      const nextFitDistance = fitDistance();
      if (!previousFitDistance) camera.position.normalize().multiplyScalar(nextFitDistance);
      else camera.position.multiplyScalar(nextFitDistance / previousFitDistance);
      previousFitDistance = nextFitDistance;
      lineMaterial.resolution.set(width, height);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container); resize();

    const onDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY }; focusTarget = null; };
    const onUp = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const ground = raycaster.intersectObject(earth)[0];
      if (latest.current.pickingLocation && ground) {
        const p = ground.point.normalize();
        latest.current.onPickLocation(THREE.MathUtils.radToDeg(Math.asin(p.y)), THREE.MathUtils.radToDeg(Math.atan2(-p.z, p.x)));
        return;
      }
      const snapshot = latest.current.snapshot;
      if (!snapshot || !snapshotCovers(snapshot, latest.current.clock.current, latest.current.revision)) return;
      let closest: string | null = null, closestPixels = 12;
      for (const object of activePoints) {
        const xyz = !latest.current.playing && object.satellite_id === latest.current.selected &&
          exactAtClock(latest.current.reading, latest.current.clock.current, latest.current.selected, latest.current.revision)
          ? latest.current.reading!.ecef_km : samplePosition(object, snapshot, latest.current.clock.current);
        if (!xyz) continue;
        const position = toVector(xyz);
        if (ground && camera.position.distanceTo(position) > ground.distance + 0.01) continue;
        const projected = position.project(camera);
        if (projected.z >= 1) continue;
        const distance = Math.hypot((projected.x - pointer.x) * rect.width / 2,
          (projected.y - pointer.y) * rect.height / 2);
        if (distance < closestPixels) { closestPixels = distance; closest = object.satellite_id; }
      }
      if (closest) latest.current.onSelect(closest);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    renderer.setAnimationLoop(() => {
      const current = latest.current;
      const now = current.clock.current;
      const real = performance.now();
      const delta = Math.min((real - lastFrame) / 1000, 0.1); lastFrame = real;
      if (lastQuality !== current.preferences.quality) {
        lastQuality = current.preferences.quality;
        renderer.setPixelRatio(earthPixelRatio(lastQuality, window.devicePixelRatio)); resize();
        pointMaterial.uniforms.pointSize.value = 3.5 * renderer.getPixelRatio();
      }
      grid.visible = current.preferences.grid;
      earthMaterial.uniforms.lighting.value = current.preferences.lighting ? 1 : 0;
      const snapshot = current.snapshot;
      if (snapshot !== previousSnapshot || current.satellites !== previousSatellites || current.groupColors !== previousColors) {
        previousSnapshot = snapshot; previousSatellites = current.satellites;
        previousColors = current.groupColors;
        const visible = new Map(current.satellites.map(sat => [sat.satellite_id, sat]));
        activePoints = snapshot?.objects.filter(item => visible.has(item.satellite_id)) || [];
        const positions = new Float32Array(activePoints.length * 3);
        const nextPositions = new Float32Array(activePoints.length * 3);
        const starts = new Float32Array(activePoints.length), ends = new Float32Array(activePoints.length);
        const indices = new Float32Array(activePoints.length);
        sampleIndices = activePoints.map(() => -1);
        const colors = new Float32Array(activePoints.length * 3);
        activePoints.forEach((item, index) => {
          positions.set(toVector(item.ecef_km[0]).toArray(), index * 3);
          nextPositions.set(toVector(item.ecef_km[1]).toArray(), index * 3);
          starts[index] = item.offsets_seconds?.[0] || 0;
          ends[index] = item.offsets_seconds?.[1] || 1;
          indices[index] = index;
          const color = new THREE.Color(current.groupColors[visible.get(item.satellite_id)!.group] || '#a8c5ed');
          colors.set(color.toArray(), index * 3);
        });
        pointGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
        pointGeometry.setAttribute('nextPosition', new THREE.BufferAttribute(nextPositions, 3).setUsage(THREE.DynamicDrawUsage));
        pointGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        pointGeometry.setAttribute('sampleStartSeconds', new THREE.BufferAttribute(starts, 1).setUsage(THREE.DynamicDrawUsage));
        pointGeometry.setAttribute('sampleEndSeconds', new THREE.BufferAttribute(ends, 1).setUsage(THREE.DynamicDrawUsage));
        pointGeometry.setAttribute('objectIndex', new THREE.BufferAttribute(indices, 1));
        pointGeometry.setDrawRange(0, activePoints.length);
      }
      const valid = snapshotCovers(snapshot, now, current.revision);
      points.visible = valid;
      pointMaterial.uniforms.simulationSeconds.value = snapshot ? (now - Date.parse(snapshot.start_utc)) / 1000 : 0;
      pointMaterial.uniforms.selectedIndex.value = activePoints.findIndex(item => item.satellite_id === current.selected);
      if (snapshot && valid) {
        const positionAttribute = pointGeometry.getAttribute('position') as THREE.BufferAttribute;
        const nextAttribute = pointGeometry.getAttribute('nextPosition') as THREE.BufferAttribute;
        const starts = pointGeometry.getAttribute('sampleStartSeconds') as THREE.BufferAttribute;
        const ends = pointGeometry.getAttribute('sampleEndSeconds') as THREE.BufferAttribute;
        let changed = false;
        activePoints.forEach((object, index) => {
          const bracket = objectBracket(object, snapshot, now);
          if (!bracket || sampleIndices[index] === bracket.index) return;
          sampleIndices[index] = bracket.index;
          const first = toVector(object.ecef_km[bracket.index]), last = toVector(object.ecef_km[bracket.index + 1]);
          positionAttribute.setXYZ(index, first.x, first.y, first.z);
          nextAttribute.setXYZ(index, last.x, last.y, last.z);
          starts.setX(index, bracket.start); ends.setX(index, bracket.end);
          changed = true;
        });
        if (changed) positionAttribute.needsUpdate = nextAttribute.needsUpdate = starts.needsUpdate = ends.needsUpdate = true;
        const sun = sampleSun(snapshot, now);
        if (sun) earthMaterial.uniforms.sunDirection.value.copy(toVector(sun).normalize());
      }
      const selected = snapshot?.objects.find(item => item.satellite_id === current.selected);
      const frozen = !current.playing && exactAtClock(current.reading, now, current.selected, current.revision);
      const selectedPosition = frozen ? current.reading!.ecef_km : selected && snapshot && valid &&
        snapshot.selected_satellite_id === current.selected ? samplePosition(selected, snapshot, now) : null;
      selectedMarker.visible = selectedHalo.visible = Boolean(selectedPosition);
      container.dataset.markerMode = selectedPosition ? frozen ? 'exact' : 'interpolated' : 'synchronizing';
      container.dataset.markerUtc = selectedPosition ? frozen ? current.reading!.timestamp : new Date(now).toISOString() : '';
      container.dataset.markerId = selectedPosition ? current.selected : '';
      if (selectedPosition) {
        selectedMarker.position.copy(toVector(selectedPosition));
        container.dataset.markerEcef = JSON.stringify([selectedMarker.position.x * EARTH_RADIUS,
          -selectedMarker.position.z * EARTH_RADIUS, selectedMarker.position.y * EARTH_RADIUS]);
        selectedHalo.position.copy(selectedMarker.position);
        selectedHalo.quaternion.copy(camera.quaternion);
        if (current.focusToken !== lastFocus) {
          lastFocus = current.focusToken;
          focusTarget = selectedMarker.position.clone().normalize().multiplyScalar(fitDistance() * Math.max(1, selectedMarker.position.length()));
        }
        const projected = selectedMarker.position.clone().project(camera);
        const visible = camera.position.dot(selectedMarker.position) > 1 && projected.z < 1 && Math.abs(projected.x) < 0.88 && Math.abs(projected.y) < 0.9;
        if (label.current) {
          label.current.style.opacity = visible ? '1' : '0';
          label.current.style.transform = `translate(${(projected.x + 1) * container.clientWidth / 2 + 16}px,${(-projected.y + 1) * container.clientHeight / 2 - 14}px)`;
        }
      } else {
        container.dataset.markerEcef = '';
        if (label.current) label.current.style.opacity = '0';
      }
      observerMarker.position.copy(surfaceVector(current.observer.lat, current.observer.lon).multiplyScalar(1.009));
      observerRing.position.copy(observerMarker.position);
      observerRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), observerMarker.position.clone().normalize());
      if (current.track !== previousTrack) {
        previousTrack = current.track;
        if (current.track) {
          lineGeometry.setPositions(current.track.ecef_km.flatMap(xyz => toVector(xyz).toArray()));
          lineGeometry.setColors(current.track.ecef_km.flatMap((_, index) =>
            new THREE.Color(current.track!.sunlit?.[index] === false ? '#637184' : '#ef87c6').toArray()));
        }
      }
      orbit.visible = Boolean(current.track && current.track.satellite_id === current.selected && current.preferences.trail && valid);
      if (current.resetToken !== lastReset) { lastReset = current.resetToken; focusTarget = initial.clone().normalize().multiplyScalar(fitDistance()); }
      if (current.zoom.token !== lastZoom) {
        lastZoom = current.zoom.token;
        focusTarget = camera.position.clone().normalize().multiplyScalar(THREE.MathUtils.clamp(camera.position.length() * (current.zoom.direction > 0 ? 0.8 : 1.25), 1.55, 36));
      }
      if (focusTarget) {
        camera.position.lerp(focusTarget, Math.min(1, delta * 4));
        if (camera.position.distanceTo(focusTarget) < 0.002) focusTarget = null;
      }
      controls.update(delta);
      if (baseReady) earthDetails.update(current.preferences.quality, camera.position.length());
      renderer.render(scene, camera);
      count++;
      if (real - fpsStart > 1500) { current.onFps(Math.round(count * 1000 / (real - fpsStart))); count = 0; fpsStart = real; }
    });

    return () => {
      disposed = true; renderer.setAnimationLoop(null); resizeObserver.disconnect(); controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        materials.forEach(material => material.dispose());
      });
      earthDetails.dispose(); day.dispose(); night.dispose(); renderer.dispose(); renderer.domElement.remove();
    };
  }, []);

  const selected = props.satellites.find(sat => sat.satellite_id === props.selected);
  return <div ref={host} className={`globe-stage ${props.pickingLocation ? 'picking-location' : ''}`} data-assets-loaded={assetsLoaded}>
    <div className="satellite-label" ref={label}><span className="label-rule" />
      <strong>{selected?.name || 'Selected object'}</strong><span>NORAD {props.selected}</span>
    </div>
    {error && <div className="canvas-error" role="alert">{error}</div>}
  </div>;
}
