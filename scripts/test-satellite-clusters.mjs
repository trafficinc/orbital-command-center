import assert from 'node:assert/strict';
import { build } from 'esbuild';
import * as THREE from 'three';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

await build({ entryPoints: { 'satellite-clusters': 'frontend/src/satellite-clusters.ts', 'cluster-panel': 'frontend/src/SatelliteClusterPanel.tsx' },
  outdir: 'artifacts', bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', external: ['three', 'react', 'react/jsx-runtime'] });
const { clusterCellSize, satelliteClusters } = await import('../artifacts/satellite-clusters.js');
const { SatelliteClusterPanel } = await import('../artifacts/cluster-panel.js');
const camera = new THREE.PerspectiveCamera(40, 800 / 600, 0.01, 150);
camera.position.set(4, 0, 0); camera.lookAt(0, 0, 0); camera.updateProjectionMatrix();
const points = Array.from({ length: 6 }, (_, index) => ({ index, position: new THREE.Vector3(1.1, 0.05 + index * 0.001, -0.05) }));
points.push({ index: 6, position: new THREE.Vector3(-1.1, 0, 0) }, { index: 7, position: new THREE.Vector3(1.1, 20, 0) },
  { index: 8, position: new THREE.Vector3(10, 0, 0) });
const clusters = satelliteClusters(points, camera, 800, 600, 0);
assert.equal(clusters.length, 1); assert.deepEqual(clusters[0].indices, [1, 2, 3, 4, 5]);
assert(points.some(point => point.position.equals(clusters[0].target)), 'Group target is an actual member, never an invented orbital position');
assert.equal(new Set(clusters.flatMap(cluster => cluster.indices)).size, 5, 'Membership is unique and conserves the eligible markers');
assert.equal(satelliteClusters(points.slice(0, 3), camera, 800, 600, 0).length, 0, 'Sparse markers remain individual');
assert.equal(satelliteClusters(points, camera, 800, 600, 0, [{ x: 0, y: 0, width: 800, height: 600 }]).length, 0, 'Do not place badges over controls');
assert.equal(clusterCellSize(2.3, 800, 600), 0);
assert(clusterCellSize(4.3, 800, 600) > clusterCellSize(3.5, 800, 600), 'Groups split as zoom approaches');
camera.position.set(2.3, 0, 0); camera.lookAt(0, 0, 0);
assert.equal(satelliteClusters(points, camera, 800, 600, 0).length, 0, 'Close-up views show individual satellites');
const satellites = Array.from({ length: 45 }, (_, index) => ({ satellite_id: String(index), name: `Satellite <${index}>`, group: 'test', element_epoch: '', inclination_deg: 0, period_minutes: 90 }));
const html = renderToStaticMarkup(React.createElement(SatelliteClusterPanel, { satellites, onSelect() {}, onZoom() {}, onClose() {} }));
assert(html.includes('45 satellites') && html.includes('1 / 3'));
assert.equal((html.match(/NORAD /g) || []).length, 20, 'Bound the member list and retain navigation to every member');
assert(html.includes('Satellite &lt;0&gt;') && html.includes('Grouped by their position on screen.'));
console.log('Passed selected-object exclusion, Earth/viewport occlusion, membership conservation, zoom expansion, UI clearance, real-member targets, and paged selection.');
