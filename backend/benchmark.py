"""Offline, real-bundle API benchmark; never updates repository data."""

import argparse
import json
import os
import platform
import statistics
import tempfile
import time
from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def percentile(values, fraction):
    return sorted(values)[min(len(values) - 1, int((len(values) - 1) * fraction + 0.5))]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--counts", type=int, nargs="+", default=[1000, 2000, 5000, 10000])
    parser.add_argument("--horizon", type=int, choices=[180, 600], default=180)
    parser.add_argument("--output", type=Path, help="Also save the generated JSON report")
    args = parser.parse_args()
    if any(not 100 <= count <= 10000 for count in args.counts):
        parser.error("counts must be between 100 and 10000")
    os.environ.update(ORBIT_OFFLINE="1", ORBIT_UPDATE_MODE="manual", ORBIT_ALLOW_BUNDLE_UPDATE="0")
    for key in ("TLE_PATH", "OPENAI_API_KEY", "OPENAI_MODEL"):
        os.environ.pop(key, None)

    from fastapi.testclient import TestClient
    from sgp4.api import accelerated
    from backend.catalog import CatalogService
    from backend import main as api

    report = {"kind": "real_bundle_api", "platform": platform.platform(), "python": platform.python_version(),
              "measured_at": datetime.now(timezone.utc).isoformat(), "samples_per_budget": 1,
              "reading_request_interval_seconds": 0.1, "reading_samples_limit": 300,
              "sgp4_accelerated": accelerated, "horizon_seconds": args.horizon,
              "transport": "in-process TestClient; excludes browser and network", "runs": []}
    with tempfile.TemporaryDirectory(prefix="orbital-benchmark-") as directory:
        start = time.perf_counter()
        service = CatalogService(Path(directory) / "fresh.sqlite3")
        report["startup_seconds"] = time.perf_counter() - start
        report["catalog_objects"] = len(service.catalog.satellites)
        report["revision"] = service.catalog.revision
        original_service = api.service
        api.service = lambda: service
        try:
            with TestClient(api.app) as client, ThreadPoolExecutor(max_workers=3) as workers:
                def payload(method, path, **kwargs):
                    response = getattr(client, method)(path, **kwargs)
                    response.raise_for_status()
                    return response.json(), len(response.content)

                query_times = {}
                for name, sources in [("all", []), ("starlink", ["starlink"]), ("oneweb", ["oneweb"]),
                                      ("combined", ["starlink", "oneweb"])]:
                    start = time.perf_counter()
                    page, _ = payload("post", "/api/catalog/search", json={"sources": sources, "limit": 200})
                    query_times[name] = {"seconds": time.perf_counter() - start, "matching": page["matching"]}
                report["filter_queries"] = query_times
                timestamp = service.catalog.recommended_time().isoformat()
                selected = "25544" if "25544" in service.catalog.satellites else next(iter(service.catalog.satellites))
                for count in args.counts:
                    service.position_cache.clear()
                    service.position_cache_bytes = 0
                    start = time.perf_counter()
                    display, _ = payload("post", "/api/catalog/display", json={"budget": count})
                    display_seconds = time.perf_counter() - start
                    ids = [selected] + [row["satellite_id"] for row in display["satellites"] if row["satellite_id"] != selected]
                    ids = ids[:count]
                    batches = [dict(timestamp=timestamp, adaptive=True, horizon_seconds=args.horizon,
                                    satellite_ids=ids[index:index + 1000],
                                    selected_satellite_id=selected if index == 0 else None)
                               for index in range(0, len(ids), 1000)]
                    start = time.perf_counter()
                    def sample(batch):
                        result, size = payload("post", "/api/positions", json=batch)
                        return result, size, time.perf_counter()

                    jobs = [workers.submit(sample, batch) for batch in batches]
                    readings = []
                    busy_forecast = None
                    forecast_overlapped = False
                    for _ in range(300):
                        tick = time.perf_counter()
                        payload("get", f"/api/satellites/{selected}/position", params={
                            "timestamp": timestamp, "lat": 40.7128, "lon": -74.006})
                        readings.append(time.perf_counter() - tick)
                        if busy_forecast is None:
                            forecast_overlapped = any(not job.done() for job in jobs)
                            tick = time.perf_counter()
                            payload("post", "/api/passes", json={"satellite_id": selected, "lat": 40.7128,
                                    "lon": -74.006, "start": timestamp, "hours": 1, "min_elevation_deg": 10})
                            busy_forecast = time.perf_counter() - tick
                        if all(job.done() for job in jobs):
                            break
                        time.sleep(0.1)
                    reading_window = time.perf_counter() - start
                    results = [job.result() for job in jobs]
                    elapsed = max(finished for _, _, finished in results) - start
                    start = time.perf_counter()
                    payload("post", "/api/passes", json={"satellite_id": selected, "lat": 40.7128,
                            "lon": -74.006, "start": timestamp, "hours": 1, "min_elevation_deg": 10})
                    forecast_seconds = time.perf_counter() - start
                    report["runs"].append({"requested": count, "sampled": len(ids), "display_query_seconds": display_seconds,
                        "buffer_seconds": elapsed, "batch_requests": len(batches),
                        "propagated": sum(len(result["objects"]) for result, _, _ in results),
                        "propagation_errors": sum(len(result["errors"]) for result, _, _ in results),
                        "buffer_response_bytes": sum(size for _, size, _ in results),
                        "concurrent_readings": len(readings), "reading_p50_seconds": statistics.median(readings),
                        "reading_sample_window_seconds": reading_window,
                        "reading_p95_seconds": percentile(readings, 0.95), "forecast_idle_seconds": forecast_seconds})
                    report["runs"][-1].update(forecast_during_sampling_seconds=busy_forecast,
                                               forecast_overlapped_sampling=forecast_overlapped)
        finally:
            api.service = original_service
        try:
            import resource
            rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            report["process_peak_rss_mib"] = rss / (1024 * 1024 if platform.system() == "Darwin" else 1024)
        except ImportError:
            report["process_peak_rss_mib"] = None
    encoded = json.dumps(report, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(encoded + "\n")
    print(encoded)


if __name__ == "__main__":
    main()
