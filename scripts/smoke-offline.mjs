import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('dist/app.js') || !existsSync('dist/app.css')) throw new Error('Run npm run build before the offline smoke check.');
const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' :
  existsSync('.venv/Scripts/python.exe') ? '.venv/Scripts/python.exe' : 'python3');
const env = { ...process.env, ORBIT_OFFLINE: '1', ORBIT_ALLOW_BUNDLE_UPDATE: '0' };
for (const key of ['TLE_PATH', 'OPENAI_API_KEY', 'OPENAI_MODEL']) delete env[key];
const result = spawnSync(python, ['-c', `
import hashlib, json, math, os, socket, tempfile
from pathlib import Path

original_connect = socket.socket.connect
def no_external_connection(sock, address):
    if sock.family in (socket.AF_INET, socket.AF_INET6) and address[0] not in ('127.0.0.1', '::1', 'localhost'):
        raise AssertionError('Offline smoke check attempted an external connection')
    return original_connect(sock, address)
socket.socket.connect = no_external_connection

def bundle_hashes():
    return {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in Path('backend/data').iterdir() if path.is_file()}

before = bundle_hashes()
with tempfile.TemporaryDirectory(prefix='orbital-offline-') as directory:
    os.environ['ORBIT_CACHE_PATH'] = str(Path(directory) / 'fresh.sqlite3')
    from fastapi.testclient import TestClient
    from backend.main import app
    with TestClient(app) as client:
        def payload(response):
            assert response.status_code == 200, response.text[:500]
            return response.json()
        status = payload(client.get('/api/status'))
        assert status['offline'] and status['mode'] == 'snapshot' and status['count'] > 0
        assert not status['assistant_enabled'] and not status['bundle']['enabled']
        assert all(group['origin'] == 'bundled' for group in status['groups'])
        for path in ['/', '/app.js', '/app.css', '/assets/earth-day.jpg', '/assets/earth-day-4k.jpg',
                     '/assets/earth-day-8k.jpg', '/assets/earth-night-2k.jpg', '/assets/earth-night-4k.jpg',
                     '/assets/earth-normal-2k.png', '/assets/earth-borders.geojson', '/assets/earth-coastlines.geojson']:
            response = client.get(path)
            assert response.status_code == 200 and response.content, path
        assert payload(client.get('/assets/earth-countries.json'))['labels']
        maps = payload(client.get('/assets/maps/manifest.json'))
        assert maps['version'] == 1 and maps['tiles']
        for tile in [maps['tiles'][0], next(tile for tile in maps['tiles'] if tile.get('terrain'))]:
            assert client.get('/assets/maps/' + tile['image']).status_code == 200
            if tile.get('terrain'):
                assert payload(client.get('/assets/maps/' + tile['terrain']))['heights_m']
        assert client.get('/assets/maps/ATTRIBUTION.txt').status_code == 200
        page = payload(client.post('/api/catalog/search', json={'limit': 10, 'catalog_revision': status['catalog_revision']}))
        assert page['total'] == status['count'] and page['satellites']
        display = payload(client.post('/api/catalog/display', json={'budget': 100, 'catalog_revision': status['catalog_revision']}))
        assert 0 < display['displayed'] <= 100
        object_id = '25544' if client.get('/api/catalog/25544').status_code == 200 else page['satellites'][0]['satellite_id']
        timestamp = status['recommended_time']
        exact = payload(client.get('/api/satellites/' + object_id + '/position', params={
            'timestamp': timestamp, 'lat': 40.7128, 'lon': -74.006, 'observer_elevation_m': 15}))
        assert exact['revision'] == status['revision'] and exact['measurement'] == 'sgp4'
        assert all(math.isfinite(value) for value in exact['ecef_km']) and exact['observer'] is not None
        buffer = payload(client.post('/api/positions', json={'timestamp': timestamp, 'adaptive': True,
            'horizon_seconds': 120, 'satellite_ids': [object_id], 'selected_satellite_id': object_id}))
        assert buffer['revision'] == status['revision'] and buffer['objects'] and not buffer['errors']
        assert buffer['sun_samples'] is not None
        track = payload(client.get('/api/satellites/' + object_id + '/track', params={'timestamp': timestamp, 'samples': 31}))
        assert len(track['timestamps']) == 31 and track['revision'] == status['revision']
        for mode in ['geometric', 'potentially_visible']:
            forecast = payload(client.post('/api/passes', json={'satellite_id': object_id, 'lat': 40.7128,
                'lon': -74.006, 'start': timestamp, 'hours': 1, 'min_elevation_deg': 10, 'visibility_mode': mode}))
            assert forecast['revision'] == status['revision'] and forecast['visibility_mode'] == mode
        assert client.post('/api/catalog/bundle').status_code == 403
        print(json.dumps({'offline': True, 'fresh_cache': True, 'objects': status['count'],
            'sources': len(status['groups']), 'static_assets': 'passed', 'exact_position': 'passed',
            'adaptive_buffer': 'passed', 'track': 'passed', 'forecast_modes': 'passed', 'ai_required': False}))
assert before == bundle_hashes(), 'Smoke check changed bundled production files'
`], { env, encoding: 'utf8', timeout: 120000, maxBuffer: 5_000_000 });
if (result.status !== 0) { console.error(result.error?.message || result.stderr || result.stdout); process.exit(result.status || 1); }
console.log(result.stdout.trim());
