import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
const result = spawnSync(python, ['-c', `
import json, os, sqlite3, tempfile, time
from contextlib import contextmanager
from pathlib import Path
from backend.catalog_index import CatalogIndex
from backend.models import CatalogQuery
count = int(os.getenv('CATALOG_BENCH_OBJECTS', '10000'))
if not 1000 <= count <= 100000:
    raise ValueError('CATALOG_BENCH_OBJECTS must be 1000-100000')
with tempfile.TemporaryDirectory() as directory:
    @contextmanager
    def connect():
        db = sqlite3.connect(Path(directory) / 'index.sqlite3')
        try:
            with db: yield db
        finally: db.close()
    index = CatalogIndex(connect)
    rows = [{'satellite_id': str(100000+i), 'name': f'Fixture {i:06d}', 'group': 'fixture',
             'element_epoch': '2026-10-12T00:00:00Z', 'inclination_deg': float(i % 180), 'period_minutes': 95.0} for i in range(count)]
    beginning = time.perf_counter()
    index.replace(rows, {row['satellite_id']: ['fixture'] for row in rows}, {}, 'fixture', 'unknown')
    build = time.perf_counter() - beginning
    beginning = time.perf_counter()
    page = index.search(CatalogQuery(limit=200, object_types=['unknown'], inclination_min=50), 'fixture', 200)
    query = time.perf_counter() - beginning
    print(json.dumps({'objects': count, 'index_build_seconds': round(build, 3), 'filtered_page_seconds': round(query, 4),
                      'matching': page['matching'], 'returned': len(page['satellites']), 'page_bytes': len(json.dumps(page))}))
`], { encoding: 'utf8', timeout: 120000 });
if (result.status !== 0) { console.error(result.stderr); process.exit(result.status || 1); }
console.log(result.stdout.trim());
