import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { MutableRefObject } from 'react';
import type { ExactReading, Observer, Preferences, Satellite, Snapshot, Track } from './types';
import { exactAtClock, sampleBracket, samplePosition, sampleSun, snapshotCovers } from './orbital-math';
import { configureEarthTexture, EarthDetailTextures, earthPixelRatio } from './earth-textures';
import { OfflineMapLayer, parseMapManifest, parseTerrain } from './offline-maps';
import { SatelliteClusterPanel } from './SatelliteClusterPanel';
import { clusterCellSize, satelliteClusters } from './satellite-clusters';
import type { SatelliteCluster } from './satellite-clusters';
import { borderAppearance, countryPlacements, mapLayers, mapContrast, MAP_CONTRAST_GLSL, parseCountryLabels } from './map-labels';
import type { CountryLabel } from './map-labels';
import { nightGroundParameters, NIGHT_GROUND_GLSL } from './night-ground';
import { EARTH_RADIUS, earthVector as toVector, surfaceVector, globeDragSpeed, markerStyle, worldUnitsPerPixel,
  earthOccludes, footprintRing, observerHorizonRing, splitOrbit, updateOrbitGeometry, geographicSegments, geographicChunks, GLOBE_CITIES } from './globe-visuals';

type Props = {
  clock: MutableRefObject<number>; snapshot: Snapshot | null; satellites: Satellite[];
  groupColors: Record<string, string>;
  reading: ExactReading | null; playing: boolean; revision?: string;
  selected: string; track: Track | null; observer: Observer; preferences: Preferences;
  focusToken: number; resetToken: number; zoom: { token: number; direction: number };
  mapFocus?: { token: number; lat: number; lon: number };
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
  const [mapStatus, setMapStatus] = useState('');
  const satellitesById = useMemo(() => new Map(props.satellites.map(satellite => [satellite.satellite_id, satellite])), [props.satellites]);
  const [clusterChoice, setClusterChoice] = useState<{ ids: string[]; target: THREE.Vector3 } | null>(null);
  const choiceRef = useRef(clusterChoice); choiceRef.current = clusterChoice;
  const groupOrigin = useRef<HTMLButtonElement | null>(null);
  const zoomGroup = useRef<() => void>(() => {});
  const clusterHint = useRef<HTMLDivElement>(null);
  useEffect(() => { setClusterChoice(null); }, [props.revision, props.satellites]);
  const closeGroup = () => {
    setClusterChoice(null);
    if (groupOrigin.current?.isConnected) groupOrigin.current.focus(); else host.current?.querySelector('canvas')?.focus();
  };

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
    renderer.domElement.tabIndex = 0;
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
    controls.minDistance = 1.06;
    controls.maxDistance = 36;
    controls.rotateSpeed = globeDragSpeed(camera.position.length());
    controls.zoomSpeed = 0.65;
    controls.zoomToCursor = true;
    controls.maxTargetRadius = 0.4;

    let disposed = false, baseReady = false, baseFailed = false;
    const manager = new THREE.LoadingManager(() => { if (!disposed && !baseFailed) { baseReady = true; setAssetsLoaded(true); } });
    manager.onError = () => { baseFailed = true; if (!disposed) setError('Earth texture could not be loaded.'); };
    const loader = new THREE.TextureLoader(manager);
    const onBaseLoad = (texture: THREE.Texture) => { if (disposed) texture.dispose(); };
    const day = loader.load('/assets/earth-day.jpg', onBaseLoad), night = loader.load('/assets/earth-night-2k.jpg', onBaseLoad);
    configureEarthTexture(day, renderer.capabilities.getMaxAnisotropy());
    configureEarthTexture(night, renderer.capabilities.getMaxAnisotropy());
    const flatNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
    flatNormal.needsUpdate = true;
    let normalMap: THREE.Texture | null = null, normalRequested = false;
    const nightGroundDefaults = nightGroundParameters(latest.current.preferences.nightGroundClarity);
    const earthMaterial = new THREE.ShaderMaterial({
      uniforms: { dayMap: { value: day }, nightMap: { value: night },
        normalMap: { value: flatNormal }, relief: { value: 0 },
        tileMap: { value: day }, tileLayer: { value: 0 }, terrainStrength: { value: 0 },
        mapContrast: { value: mapContrast(latest.current.preferences.mapContrast) },
        nightGroundAmbient: { value: nightGroundDefaults.ambient }, nightGroundGamma: { value: nightGroundDefaults.gamma },
        nightGroundRelief: { value: nightGroundDefaults.relief },
        sunDirection: { value: new THREE.Vector3(1, 0.3, 1).normalize() }, lighting: { value: 1 } },
      vertexShader: `attribute vec2 localUv; varying vec2 vUv; varying vec2 vTileUv; varying vec3 vNormal; varying vec3 vTerrainNormal;
        void main(){ vUv=uv; vTileUv=localUv; vNormal=normalize(mat3(modelMatrix)*normalize(position));
          vTerrainNormal=normalize(mat3(modelMatrix)*normal);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform sampler2D dayMap; uniform sampler2D nightMap; uniform sampler2D normalMap; uniform float relief;
        uniform sampler2D tileMap; uniform float tileLayer; uniform float terrainStrength;
        uniform vec3 sunDirection; uniform float lighting; varying vec2 vUv; varying vec2 vTileUv; varying vec3 vNormal; varying vec3 vTerrainNormal;
        ${NIGHT_GROUND_GLSL}
        ${MAP_CONTRAST_GLSL}
        void main(){ vec3 day=texture2D(dayMap,vUv).rgb; vec3 night=texture2D(nightMap,vUv).rgb;
          if(tileLayer>0.5){
            vec2 edge=min(vTileUv,vec2(1.0)-vTileUv);
            float blend=smoothstep(0.0,0.025,min(edge.x,edge.y));
            day=mix(day,texture2D(tileMap,vTileUv).rgb,blend);
          }
          day=mapSurface(day);
          vec3 normal=normalize(vNormal);
          vec3 tangent=abs(normal.y)>0.9999?vec3(1.0,0.0,0.0):normalize(vec3(normal.z,0.0,-normal.x));
          vec3 north=normalize(cross(normal,tangent));
          vec3 detail=texture2D(normalMap,vUv).xyz*2.0-1.0;
          vec3 terrain=normalize(mix(normal,normalize(vTerrainNormal),terrainStrength)+relief*(tangent*detail.x+north*detail.y));
          float facing=dot(normal,sunDirection);
          float shade=max(dot(terrain,sunDirection),0.0);
          float light=smoothstep(-0.12,0.2,facing);
          vec3 ground=nightGround(day,normal,terrain,tangent,north,facing);
          vec3 darkness=ground+night*1.8;
          vec3 surface=mix(darkness,day*(0.55+0.45*shade),light);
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
    // The base sphere has no local tile coordinates.
    earth.geometry.setAttribute('localUv', earth.geometry.getAttribute('uv').clone());
    scene.add(earth);
    let offlineMaps: OfflineMapLayer | null = null, mapManifestRequested = false;
    let lastMapUpdate = 0, lastMapOptions = '', lastMapStatus = '';
    const mapController = new AbortController();
    const updateMapStatus = (message: string) => {
      if (message !== lastMapStatus && !disposed) { lastMapStatus = message; setMapStatus(message); }
    };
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

    const geographic = new THREE.Group();
    scene.add(geographic);
    const geographicLayers = {
      countryBorders: { group: new THREE.Group(), path: '/assets/earth-borders.geojson', state: 'idle' },
      coastlines: { group: new THREE.Group(), path: '/assets/earth-coastlines.geojson', state: 'idle' },
    };
    const geographicMaterials: LineMaterial[] = [];
    const geographicLines: LineSegments2[] = [];
    Object.values(geographicLayers).forEach(layer => { layer.group.visible = false; geographic.add(layer.group); });
    let countries: { data: CountryLabel; element: HTMLSpanElement }[] = [], countriesRequested = false;
    const textMeasure = document.createElement('canvas').getContext('2d');
    const labelFont = getComputedStyle(container).fontFamily;
    const geographicController = new AbortController();
    const cityLabels = GLOBE_CITIES.map(city => {
      const element = document.createElement('span');
      element.className = 'globe-city-label'; element.textContent = city.name; element.hidden = true;
      element.setAttribute('aria-hidden', 'true'); container.appendChild(element);
      return { element, position: surfaceVector(city.lat, city.lon).multiplyScalar(1.006) };
    });

    const pointGeometry = new THREE.BufferGeometry();
    const pointMaterial = new THREE.ShaderMaterial({
      uniforms: { simulationSeconds: { value: 0 }, pointSize: { value: 4 }, opacity: { value: 1 }, selectedIndex: { value: -1 } },
      transparent: true, depthWrite: false,
      vertexColors: true,
      vertexShader: `attribute vec3 nextPosition; attribute float sampleStartSeconds;
        attribute float sampleEndSeconds; attribute float objectIndex; attribute float clustered;
        uniform float simulationSeconds; uniform float pointSize; uniform float selectedIndex;
        varying vec3 vColor; varying float vSelected;
        void main(){vColor=color;gl_PointSize=pointSize;vSelected=max(abs(objectIndex-selectedIndex)<0.5?1.0:0.0,clustered);
          float fraction=clamp((simulationSeconds-sampleStartSeconds)/(sampleEndSeconds-sampleStartSeconds),0.0,1.0);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(mix(position,nextPosition,fraction),1.0);}`,
      fragmentShader: `varying vec3 vColor; varying float vSelected; uniform float opacity;
        void main(){if(vSelected>0.5||length(gl_PointCoord-vec2(0.5))>0.5)discard;
          float edge=1.0-smoothstep(0.32,0.5,length(gl_PointCoord-vec2(0.5)));
          gl_FragColor=vec4(vColor,opacity*edge);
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
    const lineMaterial = new LineMaterial({ color: '#ffffff', vertexColors: true, linewidth: 1.8, transparent: true, opacity: 0.85, depthWrite: false });
    const orbit = new Line2(lineGeometry, lineMaterial);
    orbit.frustumCulled = false;
    orbit.visible = false;
    scene.add(orbit);
    const pastGeometry = new LineGeometry();
    const pastMaterial = new LineMaterial({ color: '#ffffff', vertexColors: true, linewidth: 1.2, transparent: true, opacity: 0.28, depthWrite: false });
    const pastOrbit = new Line2(pastGeometry, pastMaterial);
    pastOrbit.frustumCulled = false; pastOrbit.visible = false;
    const arrows = new THREE.InstancedMesh(new THREE.ConeGeometry(0.008, 0.035, 8),
      new THREE.MeshBasicMaterial({ color: '#ef87c6', transparent: true, opacity: 0.85 }), 6);
    arrows.count = 0; arrows.frustumCulled = false;
    scene.add(pastOrbit, arrows);
    const makeCoverage = (color: string) => new THREE.LineLoop(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.65, depthWrite: false }));
    const footprint = makeCoverage('#7effee'), horizon = makeCoverage('#edbd71');
    footprint.visible = horizon.visible = false;
    scene.add(footprint, horizon);
    const raycaster = new THREE.Raycaster();
    raycaster.params.Points.threshold = 0.025;
    const pointer = new THREE.Vector2();
    let down = { x: 0, y: 0 };
    let focusTarget: THREE.Vector3 | null = null;
    let activePoints: Snapshot['objects'] = [];
    const clusterButtons = new Map<string, { element: HTMLButtonElement; cluster: SatelliteCluster }>();
    let lastClusterUpdate = 0, lastClusterSnapshot: Snapshot | null = null, lastClusterSelection = '', lastClusterMode = false;
    zoomGroup.current = () => {
      const choice = choiceRef.current;
      if (choice) focusTarget = choice.target.clone().normalize().multiplyScalar(
        Math.max(2.3, camera.position.length() * 0.7, choice.target.length() * 1.12));
    };
    let sampleIndices: number[] = [];
    let selectedIndex = -1, previousSelection = '';
    let previousSnapshot: Snapshot | null = null;
    let previousSatellites: Satellite[] | null = null;
    let previousColors: Record<string, string> | null = null;
    let previousTrack: Track | null = null;
    let orbitClock = NaN, coverageKey = '';
    let directionalArrows: ReturnType<typeof splitOrbit>['arrows'] = [];
    let lastFocus = 0, lastReset = 0, lastZoom = 0, lastMapFocus = 0;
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
      pastMaterial.resolution.set(width, height);
      geographicMaterials.forEach(material => material.resolution.set(width, height));
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container); resize();

    const onDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY }; focusTarget = null;
      controls.rotateSpeed = globeDragSpeed(camera.position.length());
    };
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
      for (let objectIndex = 0; objectIndex < activePoints.length; objectIndex++) {
        if ((pointGeometry.getAttribute('clustered')?.getX(objectIndex) ?? 0) > 0) continue;
        const object = activePoints[objectIndex];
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
    const cancelFocus = () => { focusTarget = null; };
    controls.addEventListener('start', cancelFocus);

    renderer.setAnimationLoop(() => {
      const current = latest.current;
      const now = current.clock.current;
      const real = performance.now();
      const delta = Math.min((real - lastFrame) / 1000, 0.1); lastFrame = real;
      if (lastQuality !== current.preferences.quality) {
        lastQuality = current.preferences.quality;
        renderer.setPixelRatio(earthPixelRatio(lastQuality, window.devicePixelRatio)); resize();
      }
      grid.visible = current.preferences.grid;
      const layers = mapLayers(current.preferences);
      earthMaterial.uniforms.mapContrast.value = mapContrast(current.preferences.mapContrast);
      container.dataset.mapContrast = String(earthMaterial.uniforms.mapContrast.value);
      earthMaterial.uniforms.lighting.value = current.preferences.lighting ? 1 : 0;
      const nightGround = nightGroundParameters(current.preferences.nightGroundClarity);
      earthMaterial.uniforms.nightGroundAmbient.value = nightGround.ambient;
      earthMaterial.uniforms.nightGroundGamma.value = nightGround.gamma;
      earthMaterial.uniforms.nightGroundRelief.value = nightGround.relief;
      container.dataset.nightGroundClarity = String(nightGround.clarity);
      const reliefEnabled = (current.preferences.relief ?? true) && current.preferences.quality !== 'low';
      if (!reliefEnabled && normalMap) {
        earthMaterial.uniforms.normalMap.value = flatNormal;
        normalMap.dispose(); normalMap = null; normalRequested = false;
        container.dataset.terrainLoaded = 'false';
      }
      if (baseReady && reliefEnabled && !normalRequested) {
        normalRequested = true;
        new THREE.TextureLoader().loadAsync('/assets/earth-normal-2k.png').then(texture => {
          if (disposed || latest.current.preferences.quality === 'low' || latest.current.preferences.relief === false) {
            texture.dispose(); normalRequested = false; return;
          }
          configureEarthTexture(texture, renderer.capabilities.getMaxAnisotropy());
          texture.colorSpace = THREE.NoColorSpace;
          normalMap = texture; earthMaterial.uniforms.normalMap.value = texture;
          container.dataset.terrainLoaded = 'true';
        }).catch(() => { if (!disposed) container.dataset.terrainLoaded = 'unavailable'; });
      }
      earthMaterial.uniforms.relief.value = reliefEnabled && normalMap ? 0.35 : 0;
      container.dataset.terrainEnabled = String(Boolean(earthMaterial.uniforms.relief.value));
      for (const [key, layer] of Object.entries(geographicLayers)) {
        const enabled = layers[key as keyof typeof geographicLayers];
        layer.group.visible = enabled;
        if (enabled && layer.state === 'idle') {
          layer.state = 'loading';
          fetch(layer.path, { signal: geographicController.signal }).then(response => {
            if (!response.ok) throw new Error('Geographic layer unavailable');
            return response.json();
          }).then(data => {
            if (disposed) return;
            const vertices = geographicSegments(data, 1.0018);
            if (!vertices.length) throw new Error('Empty geographic layer');
            const colors = key === 'countryBorders' ? ['#080c12', '#f1dfb3'] : ['#080c12', '#c0dfeb'];
            const materials = colors.map((color, index) => {
              const material = new LineMaterial({ color, linewidth: index ? (key === 'countryBorders' ? 1.25 : 1) : 3,
                transparent: true, opacity: index ? 0.88 : 0.65, depthWrite: false });
              material.resolution.set(container.clientWidth, container.clientHeight);
              material.userData.geographicKind = key; material.userData.outline = index === 0;
              geographicMaterials.push(material);
              return material;
            });
            for (const positions of geographicChunks(vertices)) {
              const geometry = new LineSegmentsGeometry().setPositions(positions);
              materials.forEach((material, index) => {
                const lines = new LineSegments2(geometry, material);
                lines.renderOrder = index ? 6 : 5; layer.group.add(lines); geographicLines.push(lines);
              });
            }
            layer.state = 'loaded';
          }).catch(() => { if (!disposed) layer.state = 'unavailable'; });
        }
        container.dataset[key === 'countryBorders' ? 'countryBordersVisible' : 'coastlinesVisible'] = String(enabled && layer.state === 'loaded');
      }
      for (const material of geographicMaterials) {
        const appearance = borderAppearance(camera.position.length(), material.userData.geographicKind === 'coastlines');
        material.linewidth = material.userData.outline ? appearance.outlineWidth : appearance.width;
        material.opacity = material.userData.outline ? appearance.outlineOpacity : appearance.opacity;
      }
      const borderStyle = borderAppearance(camera.position.length());
      container.dataset.borderOpacity = borderStyle.opacity.toFixed(3);
      container.dataset.borderWidth = borderStyle.width.toFixed(3);
      const geographicView = camera.position.clone().normalize();
      for (const line of geographicLines) {
        const sphere = line.geometry.boundingSphere;
        line.visible = !sphere || sphere.center.dot(geographicView) + sphere.radius > 1 / camera.position.length();
      }
      const activeGeography = Object.entries(geographicLayers).filter(([key]) => layers[key as keyof typeof geographicLayers]);
      container.dataset.geographyLoaded = activeGeography.some(([, layer]) => layer.state === 'unavailable') ? 'unavailable' :
        activeGeography.length && activeGeography.every(([, layer]) => layer.state === 'loaded') ? 'true' : 'false';
      if (layers.countryNames && !countriesRequested) {
        countriesRequested = true;
        fetch('/assets/earth-countries.json', { signal: geographicController.signal }).then(response => {
          if (!response.ok) throw new Error('Country labels unavailable');
          return response.json();
        }).then(parseCountryLabels).then(labels => {
          if (disposed) return;
          countries = labels.map(data => {
            const element = document.createElement('span'); element.className = 'globe-country-label';
            element.textContent = data.name.toLocaleUpperCase('en'); element.hidden = true; element.dataset.countryId = data.id;
            element.setAttribute('aria-hidden', 'true'); container.appendChild(element);
            return { data, element };
          });
          container.dataset.countryLabelsLoaded = 'true';
        }).catch(() => { if (!disposed) container.dataset.countryLabelsLoaded = 'unavailable'; });
      }
      const snapshot = current.snapshot;
      if (snapshot !== previousSnapshot || current.satellites !== previousSatellites || current.groupColors !== previousColors) {
        previousSnapshot = snapshot; previousSatellites = current.satellites;
        previousColors = current.groupColors;
        previousSelection = ''; lastClusterUpdate = -Infinity;
        // Catalog/snapshot rebuilds replace attributes, so release their old GPU buffers.
        pointGeometry.dispose();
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
        pointGeometry.setAttribute('clustered', new THREE.BufferAttribute(new Float32Array(activePoints.length), 1).setUsage(THREE.DynamicDrawUsage));
        pointGeometry.setDrawRange(0, activePoints.length);
      }
      const valid = snapshotCovers(snapshot, now, current.revision);
      if (previousSelection !== current.selected) {
        selectedIndex = activePoints.findIndex(item => item.satellite_id === current.selected);
        previousSelection = current.selected;
      }
      const startUtc = snapshot ? Date.parse(snapshot.start_utc) : now;
      const elapsed = (now - startUtc) / 1000;
      points.visible = valid;
      container.dataset.renderedObjects = String(valid ? activePoints.length : 0);
      const style = markerStyle(camera.position.length(), activePoints.length);
      pointMaterial.uniforms.pointSize.value = style.pixels * renderer.getPixelRatio();
      pointMaterial.uniforms.opacity.value = style.opacity;
      container.dataset.markerPixels = style.pixels.toFixed(2);
      container.dataset.markerOpacity = style.opacity.toFixed(2);
      pointMaterial.uniforms.simulationSeconds.value = elapsed;
      pointMaterial.uniforms.selectedIndex.value = selectedIndex;
      if (snapshot && valid) {
        const positionAttribute = pointGeometry.getAttribute('position') as THREE.BufferAttribute;
        const nextAttribute = pointGeometry.getAttribute('nextPosition') as THREE.BufferAttribute;
        const starts = pointGeometry.getAttribute('sampleStartSeconds') as THREE.BufferAttribute;
        const ends = pointGeometry.getAttribute('sampleEndSeconds') as THREE.BufferAttribute;
        let changed = false;
        const fallbackOffsets = [0, (Date.parse(snapshot.end_utc) - startUtc) / 1000];
        activePoints.forEach((object, index) => {
          const bracket = sampleBracket(object.offsets_seconds || fallbackOffsets, elapsed);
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
      const selected = activePoints[selectedIndex];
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
        const pixelScale = worldUnitsPerPixel(-selectedMarker.position.clone().applyMatrix4(camera.matrixWorldInverse).z, camera.fov, container.clientHeight);
        selectedMarker.scale.setScalar(pixelScale * 4 / 0.014);
        selectedHalo.scale.setScalar(pixelScale * 10 / 0.025);
        if (current.focusToken !== lastFocus) {
          lastFocus = current.focusToken;
          focusTarget = selectedMarker.position.clone().normalize().multiplyScalar(fitDistance() * Math.max(1, selectedMarker.position.length()));
        }
        const projected = selectedMarker.position.clone().project(camera);
        const visible = !earthOccludes(selectedMarker.position, camera.position) && projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < 0.88 && Math.abs(projected.y) < 0.9;
        if (label.current) {
          label.current.style.opacity = visible ? '1' : '0';
          const x = THREE.MathUtils.clamp((projected.x + 1) * container.clientWidth / 2 + 16, 8, Math.max(8, container.clientWidth - label.current.offsetWidth - 8));
          const y = THREE.MathUtils.clamp((-projected.y + 1) * container.clientHeight / 2 - 14, 8, Math.max(8, container.clientHeight - label.current.offsetHeight - 80));
          label.current.style.transform = `translate(${x}px,${y}px)`;
        }
      } else {
        container.dataset.markerEcef = '';
        if (label.current) label.current.style.opacity = '0';
      }
      observerMarker.position.copy(surfaceVector(current.observer.lat, current.observer.lon).multiplyScalar(1.009));
      const observerPixelScale = worldUnitsPerPixel(-observerMarker.position.clone().applyMatrix4(camera.matrixWorldInverse).z, camera.fov, container.clientHeight);
      observerMarker.scale.setScalar(observerPixelScale * 3.5 / 0.012);
      observerRing.scale.setScalar(observerPixelScale * 8 / 0.025);
      observerRing.position.copy(observerMarker.position);
      observerRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), observerMarker.position.clone().normalize());
      const orbitValid = Boolean(current.track && current.track.satellite_id === current.selected && current.track.revision === current.revision &&
        now >= Date.parse(current.track.timestamps[0]) && now <= Date.parse(current.track.timestamps.at(-1)!) && current.preferences.trail && valid);
      if (current.track !== previousTrack || Math.abs(now - orbitClock) >= 1000 || (!current.playing && now !== orbitClock) || !Number.isFinite(orbitClock)) {
        previousTrack = current.track;
        orbitClock = now;
        if (current.track) {
          const path = splitOrbit(current.track, now);
          for (const [line, geometry, part] of [[orbit, lineGeometry, path.future], [pastOrbit, pastGeometry, path.past]] as const) {
            line.userData.covered = path.covered;
            line.userData.hasPoints = part.positions.length >= 6;
            if (line.userData.hasPoints) updateOrbitGeometry(geometry, part);
          }
          arrows.count = path.covered ? path.arrows.length : 0;
          directionalArrows = path.arrows;
        }
      }
      orbit.visible = orbitValid && orbit.userData.covered && orbit.userData.hasPoints;
      pastOrbit.visible = orbitValid && pastOrbit.userData.covered && pastOrbit.userData.hasPoints;
      arrows.visible = orbitValid && orbit.userData.covered;
      if (arrows.visible && current.track) {
        directionalArrows.forEach((arrow, index) => {
          const depth = -arrow.position.clone().applyMatrix4(camera.matrixWorldInverse).z;
          const scale = worldUnitsPerPixel(depth, camera.fov, container.clientHeight) * 10 / 0.035;
          arrows.setMatrixAt(index, new THREE.Matrix4().compose(arrow.position,
            new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), arrow.direction), new THREE.Vector3(scale, scale, scale)));
        });
        arrows.instanceMatrix.needsUpdate = true;
      }
      container.dataset.orbitRevision = orbitValid ? current.track!.revision : '';
      footprint.visible = horizon.visible = Boolean(current.preferences.coverage && selectedPosition);
      if (footprint.visible && selectedPosition) {
        const key = `${Math.floor(now / 100)}:${current.selected}:${current.revision}:${current.observer.lat}:${current.observer.lon}:${current.observer.elevation_m}:${current.playing ? '' : selectedPosition.join(',')}`;
        if (key !== coverageKey) {
          coverageKey = key;
          const groundPoints = footprintRing(toVector(selectedPosition));
          const skyPoints = observerHorizonRing(surfaceVector(current.observer.lat, current.observer.lon), toVector(selectedPosition).length(), current.observer.elevation_m ?? 0);
          footprint.geometry.setFromPoints(groundPoints); horizon.geometry.setFromPoints(skyPoints);
          footprint.visible = groundPoints.length > 0; horizon.visible = skyPoints.length > 0;
        }
      }
      const occupied: { x: number; y: number; width: number; height: number }[] = [];
      if (label.current?.style.opacity === '1') {
        const rect = label.current.getBoundingClientRect(), bounds = container.getBoundingClientRect();
        occupied.push({ x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height });
      }
      const bounds = container.getBoundingClientRect();
      for (const element of container.parentElement?.querySelectorAll('.scene-header, .scene-corner, .scene-toolbar, .scene-legend, .mobile-object-summary, .map-attribution, .satellite-cluster-panel, .cluster-hint:not([hidden])') || []) {
        const rect = element.getBoundingClientRect();
        if (rect.width && rect.height) occupied.push({ x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height });
      }
      for (const { element, cluster } of clusterButtons.values()) if (!element.hidden) occupied.push(cluster);
      const countryBoxes = layers.countryNames ? countryPlacements(countries.map(country => country.data), camera,
        container.clientWidth, container.clientHeight, occupied, (name, size) => {
          if (!textMeasure) return name.length * size * 0.65;
          textMeasure.font = `500 ${size}px ${labelFont}`; return textMeasure.measureText(name).width;
        }) : [];
      const placements = new Map(countryBoxes.map(box => [box.id, box]));
      for (const country of countries) {
        const box = placements.get(country.data.id);
        if (country.element.hidden !== !box) country.element.hidden = !box;
        if (box) {
          const fontSize = `${box.fontSize}px`, transform = `translate(${box.x}px,${box.y}px)`;
          if (country.element.style.fontSize !== fontSize) country.element.style.fontSize = fontSize;
          if (country.element.style.transform !== transform) country.element.style.transform = transform;
        }
      }
      occupied.push(...countryBoxes);
      container.dataset.countryLabelCount = String(countryBoxes.length);
      let cityCount = 0;
      for (const city of cityLabels) {
        city.element.hidden = true;
        if (!layers.cityNames || camera.position.length() > 2.8 || cityCount >= 6 || earthOccludes(city.position, camera.position)) continue;
        const screen = city.position.clone().project(camera);
        const x = (screen.x + 1) * container.clientWidth / 2, y = (1 - screen.y) * container.clientHeight / 2;
        const width = city.element.textContent!.length * 7 + 14, height = 20;
        if (screen.z < -1 || screen.z > 1 || x < 12 || y < 12 || x + width > container.clientWidth - 12 || y + height > container.clientHeight - 90 ||
          occupied.some(rect => x < rect.x + rect.width + 8 && x + width + 8 > rect.x && y < rect.y + rect.height + 8 && y + height + 8 > rect.y)) continue;
        occupied.push({ x, y, width, height });
        city.element.hidden = false; city.element.style.transform = `translate(${x}px,${y}px)`; cityCount++;
      }
      container.dataset.cityLabelCount = String(cityCount);
      container.dataset.coverageVisible = String(footprint.visible && horizon.visible);
      container.dataset.futureOrbitVisible = String(orbit.visible);
      container.dataset.pastOrbitVisible = String(pastOrbit.visible);
      container.dataset.orbitArrowCount = String(arrows.visible ? arrows.count : 0);
      if (current.resetToken !== lastReset) { lastReset = current.resetToken; focusTarget = initial.clone().normalize().multiplyScalar(fitDistance()); }
      if (current.zoom.token !== lastZoom) {
        lastZoom = current.zoom.token;
        focusTarget = camera.position.clone().normalize().multiplyScalar(THREE.MathUtils.clamp(camera.position.length() * (current.zoom.direction > 0 ? 0.8 : 1.25), 1.06, 36));
      }
      if (current.mapFocus && current.mapFocus.token !== lastMapFocus) {
        lastMapFocus = current.mapFocus.token;
        focusTarget = surfaceVector(current.mapFocus.lat, current.mapFocus.lon).multiplyScalar(1.18);
      }
      if (focusTarget) {
        controls.target.lerp(new THREE.Vector3(), Math.min(1, delta * 5));
        camera.position.lerp(focusTarget, Math.min(1, delta * 4));
        if (camera.position.distanceTo(focusTarget) < 0.002) focusTarget = null;
      }
      controls.rotateSpeed = globeDragSpeed(camera.position.length());
      controls.update(delta);
      if (camera.position.length() < 1.06) { camera.position.setLength(1.06); controls.update(0); }
      container.dataset.cameraRadius = camera.position.length().toFixed(4);
      container.dataset.cameraPosition = JSON.stringify(camera.position.toArray());
      container.dataset.cameraTarget = JSON.stringify(controls.target.toArray());
      const grouping = valid && current.preferences.satelliteClustering !== false &&
        clusterCellSize(camera.position.length(), container.clientWidth, container.clientHeight) > 0;
      if ((grouping && real - lastClusterUpdate >= 100) || snapshot !== lastClusterSnapshot || current.selected !== lastClusterSelection || grouping !== lastClusterMode) {
        lastClusterUpdate = real; lastClusterSnapshot = snapshot; lastClusterSelection = current.selected; lastClusterMode = grouping;
        const mask = pointGeometry.getAttribute('clustered') as THREE.BufferAttribute | undefined;
        const inputs: { index: number; position: THREE.Vector3 }[] = [];
        if (grouping && mask) {
          const first = pointGeometry.getAttribute('position'), next = pointGeometry.getAttribute('nextPosition');
          const starts = pointGeometry.getAttribute('sampleStartSeconds'), ends = pointGeometry.getAttribute('sampleEndSeconds');
          for (let index = 0; index < activePoints.length; index++) {
            const fraction = THREE.MathUtils.clamp((elapsed - starts.getX(index)) / (ends.getX(index) - starts.getX(index)), 0, 1);
            inputs.push({ index, position: new THREE.Vector3().fromBufferAttribute(first, index)
              .lerp(new THREE.Vector3().fromBufferAttribute(next, index), fraction) });
          }
        }
        const blockers: { x: number; y: number; width: number; height: number }[] = [];
        const bounds = container.getBoundingClientRect();
        for (const element of container.parentElement?.querySelectorAll('.scene-header, .scene-corner, .scene-toolbar, .scene-legend, .mobile-object-summary, .map-attribution') || []) {
          const rect = element.getBoundingClientRect();
          if (rect.width && rect.height) blockers.push({ x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height });
        }
        if (selectedPosition && !earthOccludes(toVector(selectedPosition), camera.position)) {
          const screen = toVector(selectedPosition).project(camera);
          blockers.push({ x: (screen.x + 1) * container.clientWidth / 2 - 16,
            y: (1 - screen.y) * container.clientHeight / 2 - 16, width: 32, height: 32 });
        }
        if (label.current?.style.opacity === '1') {
          const rect = label.current.getBoundingClientRect();
          blockers.push({ x: rect.left - bounds.left, y: rect.top - bounds.top, width: rect.width, height: rect.height });
        }
        const groups = grouping ? satelliteClusters(inputs, camera, container.clientWidth, container.clientHeight, selectedIndex, blockers) : [];
        const clustered = new Set(groups.flatMap(group => group.indices));
        if (mask) {
          let changed = false;
          for (let index = 0; index < activePoints.length; index++) {
            const value = clustered.has(index) ? 1 : 0;
            if (mask.getX(index) !== value) { mask.setX(index, value); changed = true; }
          }
          if (changed) mask.needsUpdate = true;
        }
        const keys = new Set(groups.map(group => group.key));
        for (const [key, item] of clusterButtons) if (!keys.has(key)) { item.element.remove(); clusterButtons.delete(key); }
        for (const cluster of groups) {
          let item = clusterButtons.get(cluster.key);
          if (!item) {
            const element = document.createElement('button'); element.type = 'button'; element.className = 'satellite-cluster';
            item = { element, cluster }; const row = item;
            element.onclick = () => {
              const current = latest.current;
              if (current.snapshot !== previousSnapshot || !snapshotCovers(current.snapshot, current.clock.current, current.revision)) return;
              groupOrigin.current = element;
              setClusterChoice({ ids: row.cluster.indices.map(index => activePoints[index].satellite_id), target: row.cluster.target.clone() });
            };
            clusterButtons.set(cluster.key, item); container.appendChild(element);
          }
          item.cluster = cluster;
          item.element.textContent = cluster.indices.length.toLocaleString();
          item.element.setAttribute('aria-label', `${cluster.indices.length} satellites, open group`);
          item.element.title = `${cluster.indices.length} satellites grouped on screen. Select to explore.`;
          item.element.style.transform = `translate(${cluster.x}px,${cluster.y}px)`;
          item.element.style.width = `${cluster.width}px`; item.element.style.height = `${cluster.height}px`;
        }
        container.dataset.satelliteClusters = String(groups.length);
        container.dataset.clusteredSatellites = String(clustered.size);
        if (clusterHint.current) {
          clusterHint.current.hidden = groups.length === 0;
          clusterHint.current.textContent = `${groups.length} groups · select to explore`;
        }
      }
      if (baseReady) earthDetails.update(current.preferences.quality, camera.position.length());
      const mapEnabled = current.preferences.offlineDetail !== false;
      if (baseReady && mapEnabled && !mapManifestRequested) {
        mapManifestRequested = true;
        fetch('/assets/maps/manifest.json', { signal: mapController.signal }).then(response => {
          if (!response.ok) throw new Error('Offline maps unavailable');
          return response.json();
        }).then(parseMapManifest).then(manifest => {
          if (disposed) return;
          offlineMaps = new OfflineMapLayer(manifest, earthMaterial, renderer.capabilities.getMaxAnisotropy(),
            renderer.capabilities.maxTextureSize, url => detailLoader.loadAsync(url), async (url, signal) => {
              const response = await fetch(url, { signal });
              if (!response.ok) throw new Error('Terrain unavailable');
              return parseTerrain(await response.json());
            });
          scene.add(offlineMaps.group);
          container.dataset.offlineMapSource = manifest.imagery_source;
          container.dataset.offlineMapDate = manifest.imagery_date;
          container.dataset.offlineMapsAvailable = 'true';
        }).catch(() => {
          if (!disposed) { container.dataset.offlineMapsAvailable = 'false'; updateMapStatus('Global imagery · local'); }
        });
      }
      const mapOptions = `${mapEnabled}:${current.preferences.quality}:${reliefEnabled}`;
      if (offlineMaps && (real - lastMapUpdate > 200 || mapOptions !== lastMapOptions)) {
        lastMapUpdate = real; lastMapOptions = mapOptions;
        offlineMaps.update(camera, current.preferences.quality, mapEnabled, reliefEnabled);
        const stats = offlineMaps.stats;
        container.dataset.offlineMapTiles = String(stats.loaded);
        container.dataset.regionalMapTiles = String(stats.regional);
        container.dataset.offlineTerrainTiles = String(stats.terrain);
        container.dataset.offlineMapPending = String(stats.pending);
        container.dataset.offlineMapReady = String(stats.ready);
        updateMapStatus(stats.regional ? `Regional imagery · 500 m${stats.terrain ? ' · terrain' : ''}` :
          stats.loaded ? 'Global imagery · 2 km' : 'Global imagery · local');
      }
      renderer.render(scene, camera);
      count++;
      if (real - fpsStart > 1500) {
        current.onFps(Math.round(count * 1000 / (real - fpsStart)));
        container.dataset.fps = String(Math.round(count * 1000 / (real - fpsStart)));
        container.dataset.gpuGeometries = String(renderer.info.memory.geometries);
        container.dataset.gpuTextures = String(renderer.info.memory.textures);
        count = 0; fpsStart = real;
      }
    });

    return () => {
      disposed = true; renderer.setAnimationLoop(null); resizeObserver.disconnect();
      controls.removeEventListener('start', cancelFocus); controls.dispose(); geographicController.abort(); mapController.abort();
      offlineMaps?.dispose();
      clusterButtons.forEach(item => item.element.remove()); zoomGroup.current = () => {};
      cityLabels.forEach(city => city.element.remove()); countries.forEach(country => country.element.remove());
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
        mesh.geometry?.dispose();
        const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
        materials.forEach(material => material.dispose());
      });
      earthDetails.dispose(); flatNormal.dispose(); normalMap?.dispose(); day.dispose(); night.dispose(); renderer.dispose(); renderer.domElement.remove();
    };
  }, []);

  const selected = props.satellites.find(sat => sat.satellite_id === props.selected);
  return <div ref={host} className={`globe-stage ${props.pickingLocation ? 'picking-location' : ''}`} data-assets-loaded={assetsLoaded}>
    <div className="satellite-label" ref={label}><span className="label-rule" />
      <strong>{selected?.name || 'Selected object'}</strong><span>NORAD {props.selected}</span>
    </div>
    <div className="map-attribution" aria-label="Map imagery attribution">
      {mapStatus && <span>{mapStatus}</span>}
      <a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography/" target="_blank" rel="noreferrer" title="NASA Blue Marble, June 2004 composite">NASA imagery</a>
      <a href="/assets/maps/ATTRIBUTION.txt" target="_blank" rel="noreferrer">Terrain credits</a>
    </div>
    <div ref={clusterHint} className="cluster-hint" hidden />
    {clusterChoice && <SatelliteClusterPanel key={clusterChoice.ids.join(':')} satellites={clusterChoice.ids.flatMap(id => {
      const satellite = satellitesById.get(id); return satellite ? [satellite] : [];
    })} onSelect={id => { props.onSelect(id); setClusterChoice(null); }} onZoom={() => { zoomGroup.current(); setClusterChoice(null); }} onClose={closeGroup} />}
    {error && <div className="canvas-error" role="alert">{error}</div>}
  </div>;
}
