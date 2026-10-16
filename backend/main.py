import os
import ipaddress
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from urllib.parse import urlsplit

from backend.catalog import CatalogService
from backend.models import PassRequest, PositionQuery, SnapshotArgs, CatalogQuery, DisplayQuery
from backend.catalog_index import CatalogChanged
from backend.propagation import PropagationBusy, PropagationCancelled


@asynccontextmanager
async def lifespan(app):
    service().start()
    yield
    service().stop()


app = FastAPI(title="Orbital Command Center", lifespan=lifespan)


@lru_cache
def service():
    return CatalogService()


def catalog():
    return service().catalog


def orbital_call(operation, args):
    try:
        return operation(**args)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/api/satellites")
def satellites():
    return catalog().list_satellites()


@app.get("/api/status")
def status():
    return service().status()


@app.get("/api/sources")
def sources():
    return {"sources": service().status()["sources"]}


@app.post("/api/catalog/refresh")
def refresh(background: BackgroundTasks):
    if service().update_mode == "manual":
        return service().status()
    background.add_task(service().refresh)
    return service().status()


@app.post("/api/catalog/bundle", status_code=202)
def update_bundle(request: Request, background: BackgroundTasks):
    current = service()
    if not current.bundle_enabled or current.custom:
        raise HTTPException(status_code=403, detail="Bundled updates are not enabled for this catalog")
    try:
        local_client = request.client is not None and ipaddress.ip_address(request.client.host).is_loopback
    except ValueError:
        local_client = False
    host = request.url.hostname
    origin = request.headers.get("origin")
    try:
        parsed_origin = urlsplit(origin) if origin else None
        same_origin = not parsed_origin or (parsed_origin.netloc == request.url.netloc and parsed_origin.scheme == request.url.scheme)
    except ValueError:
        same_origin = False
    if (not local_client or host not in {"localhost", "127.0.0.1", "::1"} or not same_origin or
        request.headers.get("sec-fetch-site", "same-origin") not in {"same-origin", "none"} or
        not secrets.compare_digest(request.headers.get("x-bundle-token", "").encode(), current.bundle_token.encode())):
        raise HTTPException(status_code=403, detail="Bundled updates require a local same-origin maintainer request")
    try:
        current.begin_bundle_update()
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    background.add_task(current.update_bundle)
    return current.status()


@app.get("/api/catalog")
def search_catalog(query: str = Query(default="", max_length=100), group: str | None = None,
                   limit: int = Query(default=200, ge=1, le=500), cursor: str | None = Query(default=None, max_length=2048)):
    return catalog_query(CatalogQuery(query=query, sources=[group] if group else [], limit=limit, cursor=cursor))


def catalog_query(request, display=False):
    try:
        return JSONResponse(service().search(request, display))
    except CatalogChanged as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/catalog/search")
def filtered_catalog(request: CatalogQuery):
    return catalog_query(request)


@app.post("/api/catalog/display")
def display_catalog(request: DisplayQuery):
    return catalog_query(request, True)


@app.get("/api/catalog/{satellite_id}")
def catalog_object(satellite_id: str):
    return orbital_call(service().satellite, {"satellite_id": satellite_id})


@app.post("/api/positions")
async def snapshots(request: SnapshotArgs, connection: Request):
    current = service()
    try:
        result = await current.snapshot_work.run(
            lambda cancelled: orbital_call(current.positions, {"args": request.model_dump(), "cancelled": cancelled}),
            connection.is_disconnected)
        return JSONResponse(result)
    except PropagationBusy as error:
        raise HTTPException(status_code=503, detail=str(error), headers={"Retry-After": "1"}) from error
    except PropagationCancelled as error:
        raise HTTPException(status_code=499, detail=str(error)) from error


@app.get("/api/satellites/{satellite_id}/track")
def track(satellite_id: str, timestamp: datetime = Query(...),
          minutes: int = Query(default=120, ge=10, le=1440),
          samples: int = Query(default=181, ge=10, le=361)):
    return orbital_call(catalog().track, {"satellite_id": satellite_id, "timestamp": timestamp,
                                        "minutes": minutes, "samples": samples})


@app.get("/api/satellites/{satellite_id}/position")
def position(satellite_id: str, timestamp: datetime = Query(...),
             lat: float | None = Query(default=None, ge=-90, le=90),
             lon: float | None = Query(default=None, ge=-180, le=180),
             observer_elevation_m: float = Query(default=0, ge=-500, le=9000)):
    try:
        args = PositionQuery(satellite_id=satellite_id, timestamp=timestamp, lat=lat, lon=lon,
                             observer_elevation_m=observer_elevation_m)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return orbital_call(catalog().position, args.model_dump())


@app.post("/api/passes")
def passes(request: PassRequest):
    return orbital_call(catalog().passes, request.model_dump())


class Observer(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    observer: Observer | None = None


@app.post("/api/chat")
def chat(request: ChatRequest):
    model = os.getenv("OPENAI_MODEL")
    if not model or not os.getenv("OPENAI_API_KEY"):
        raise HTTPException(status_code=503, detail="Optional assistant is not configured")
    try:
        from openai import OpenAIError
        from backend.agent import answer
    except ImportError as error:
        raise HTTPException(status_code=503, detail="Install backend/requirements-ai.txt to enable the optional assistant") from error
    try:
        return answer(request.message, catalog(), model, datetime.now(timezone.utc),
                      request.observer.model_dump() if request.observer else None)
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    except OpenAIError as error:
        raise HTTPException(status_code=502, detail="Assistant provider request failed") from error


DIST = Path(__file__).resolve().parents[1] / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/")
    def index():
        return FileResponse(DIST / "index.html")

    @app.get("/{file_name}", include_in_schema=False)
    def frontend_file(file_name: str):
        if file_name not in {"app.js", "app.css", "app.js.map", "app.css.map"}:
            raise HTTPException(status_code=404, detail="Not found")
        return FileResponse(DIST / file_name)

