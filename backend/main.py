"""Local FastAPI server for the Self-Hosted 3D Asset Studio."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from mesh_processor import (
    ALLOWED_EXPORT_FORMATS,
    decimate_glb,
    ensure_glb,
    export_model_format,
    inspect_mesh_stats,
    normalize_glb,
    split_parts_glb,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = Path(__file__).resolve().parent
MODELS_DIR = BACKEND_DIR / "generated_models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

load_dotenv(ROOT_DIR / ".env")
load_dotenv(BACKEND_DIR / ".env")


def get_colab_url() -> str:
    return os.getenv("COLAB_GPU_URL", "").strip().rstrip("/")


cors_raw = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
cors_origins = [o.strip() for o in cors_raw.split(",") if o.strip()]

app = FastAPI(title="Self-Hosted 3D Asset Studio API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins + ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _slugify(value: str, fallback: str = "asset") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", value.strip()).strip("_").lower()
    return (cleaned[:40] if cleaned else fallback)


def _model_dir(model_id: str) -> Path:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", model_id)
    if not safe_id:
        raise HTTPException(status_code=400, detail="Invalid model_id")
    return MODELS_DIR / safe_id


def _load_meta(model_id: str) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    meta_path = mdir / "meta.json"
    if not meta_path.exists():
        raise HTTPException(status_code=404, detail=f"Model '{model_id}' not found")
    return json.loads(meta_path.read_text(encoding="utf-8"))


def _save_meta(model_id: str, meta: dict[str, Any]) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    mdir.mkdir(parents=True, exist_ok=True)
    (mdir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta


def _refresh_meta_from_disk(model_id: str) -> dict[str, Any]:
    meta = _load_meta(model_id)
    mdir = _model_dir(model_id)
    active_glb = mdir / "model.glb"
    raw_glb = mdir / "raw_high.glb"
    stats = inspect_mesh_stats(active_glb)
    meta.update(stats)
    meta["file_size_bytes"] = active_glb.stat().st_size if active_glb.exists() else 0
    meta["raw_file_size_bytes"] = raw_glb.stat().st_size if raw_glb.exists() else meta["file_size_bytes"]
    meta["has_thumbnail"] = (mdir / "thumb.png").exists()
    raw_faces = int(meta.get("raw_faces", meta.get("faces", 0)))
    meta["is_decimated"] = raw_faces > 0 and meta.get("faces", 0) < int(raw_faces * 0.92)
    return _save_meta(model_id, meta)


def _finalize_saved_glb(
    raw_glb_bytes: bytes,
    name: str,
    source: str,
    prompt: str,
    settings: dict[str, Any],
) -> dict[str, Any]:
    """Persist untouched full-quality raw_high.glb + active model.glb + optional local post-ops."""
    model_id = f"{_slugify(name)}_{uuid.uuid4().hex[:8]}"
    mdir = MODELS_DIR / model_id
    mdir.mkdir(parents=True, exist_ok=True)

    raw_glb = mdir / "raw_high.glb"
    active_glb = mdir / "model.glb"
    raw_glb.write_bytes(raw_glb_bytes)
    active_glb.write_bytes(raw_glb_bytes)

    raw_stats = inspect_mesh_stats(raw_glb)
    meta: dict[str, Any] = {
        "id": model_id,
        "name": name,
        "source": source,
        "prompt": prompt,
        "settings": settings,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "raw_faces": raw_stats["faces"],
        "raw_vertices": raw_stats["vertices"],
        **raw_stats,
    }
    _save_meta(model_id, meta)

    if settings.get("split_parts"):
        split_parts_glb(active_glb, active_glb)
    if settings.get("low_poly"):
        target_faces = int(settings.get("target_faces") or 35000)
        decimate_glb(active_glb, active_glb, target_faces=target_faces)

    return _refresh_meta_from_disk(model_id)


LOCAL_JOBS: dict[str, dict[str, Any]] = {}


async def _forward_to_colab(
    endpoint: str,
    data: dict[str, Any],
    files: Optional[dict[str, Any]] = None,
    local_job_id: Optional[str] = None,
) -> bytes:
    """Call Colab worker (supports both async job_id polling and direct GLB binary response)."""
    colab_url = get_colab_url()
    if not colab_url:
        raise HTTPException(
            status_code=503,
            detail="COLAB_GPU_URL is not configured. Start /colab/colab_3d_server.ipynb on Google Colab and set COLAB_GPU_URL in .env or top bar.",
        )

    def _set_prog(progress: int, stage: str) -> None:
        if local_job_id and local_job_id in LOCAL_JOBS:
            LOCAL_JOBS[local_job_id]["progress"] = max(LOCAL_JOBS[local_job_id]["progress"], progress)
            LOCAL_JOBS[local_job_id]["stage"] = stage

    headers = {"ngrok-skip-browser-warning": "true"}
    async with httpx.AsyncClient(timeout=httpx.Timeout(180.0, connect=15.0)) as client:
        _set_prog(5, "Uploading to Colab T4 GPU...")
        try:
            resp = await client.post(f"{colab_url}{endpoint}", data=data, files=files, headers=headers)
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"Failed to reach Colab GPU worker: {exc}") from exc

        if resp.status_code >= 400:
            raise HTTPException(status_code=resp.status_code, detail=f"Colab error: {resp.text[:400]}")

        content_type = resp.headers.get("content-type", "")
        if "application/json" not in content_type:
            _set_prog(95, "Saving full-quality .GLB locally...")
            return resp.content

        payload = resp.json()
        job_id = payload.get("job_id")
        if not job_id:
            raise HTTPException(status_code=502, detail=f"Unexpected Colab JSON response: {payload}")

        _set_prog(10, "Queued on Tesla T4 GPU...")

        # Poll async job up to 10 minutes
        for _ in range(400):
            await asyncio.sleep(1.5)
            st = await client.get(f"{colab_url}/jobs/{job_id}", headers=headers)
            if st.status_code >= 400:
                raise HTTPException(status_code=502, detail=f"Colab job poll failed: {st.text[:300]}")
            info = st.json()
            status = info.get("status")
            colab_prog = int(info.get("progress") or 0)
            colab_stage = str(info.get("stage") or "Processing on T4 GPU...")

            if local_job_id and local_job_id in LOCAL_JOBS:
                cur = int(LOCAL_JOBS[local_job_id]["progress"])
                # Smoothly tick up toward next stage ceiling so user sees continuous progress
                ceiling = 18 if colab_prog < 20 else (52 if colab_prog < 55 else (82 if colab_prog < 85 else 94))
                smooth = max(cur, colab_prog)
                if smooth < ceiling:
                    smooth += 1
                LOCAL_JOBS[local_job_id]["progress"] = min(94, smooth)
                LOCAL_JOBS[local_job_id]["stage"] = colab_stage

            if status == "failed":
                raise HTTPException(status_code=500, detail=info.get("error", "Colab generation failed"))
            if status == "completed":
                _set_prog(95, "Downloading full-quality .GLB from Colab...")
                dl = await client.get(f"{colab_url}/jobs/{job_id}/result", headers=headers)
                if dl.status_code >= 400:
                    raise HTTPException(status_code=502, detail=f"Failed downloading result GLB: {dl.text[:300]}")
                return dl.content

        raise HTTPException(status_code=504, detail="Colab 3D generation timed out after 10 minutes.")


async def _run_local_generation_job(
    local_job_id: str,
    endpoint: str,
    data: dict[str, Any],
    files: Optional[dict[str, Any]],
    asset_name: str,
    source: str,
    prompt: str,
    settings: dict[str, Any],
) -> None:
    try:
        glb_bytes = await _forward_to_colab(endpoint, data=data, files=files, local_job_id=local_job_id)
        LOCAL_JOBS[local_job_id]["progress"] = 97
        LOCAL_JOBS[local_job_id]["stage"] = "Auto-saving & inspecting mesh..."
        meta = _finalize_saved_glb(glb_bytes, asset_name, source, prompt, settings)
        LOCAL_JOBS[local_job_id].update(
            {
                "status": "completed",
                "progress": 100,
                "stage": "Completed! Auto-downloading full .GLB...",
                "model": meta,
                "auto_download_url": f"/api/models/{meta['id']}/file?variant=high&download=1",
            }
        )
    except HTTPException as exc:
        LOCAL_JOBS[local_job_id].update({"status": "failed", "error": str(exc.detail)})
    except Exception as exc:
        LOCAL_JOBS[local_job_id].update({"status": "failed", "error": str(exc)})


class ColabUrlBody(BaseModel):
    colab_url: str


class DecimateBody(BaseModel):
    target_faces: int = 35000


class NormalizeBody(BaseModel):
    target_height: float = 1.8


@app.get("/api/health")
async def health_check() -> dict[str, Any]:
    colab_url = get_colab_url()
    colab_online = False
    gpu_info: dict[str, Any] = {}
    if colab_url:
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                r = await client.get(
                    f"{colab_url}/health",
                    headers={"ngrok-skip-browser-warning": "true"},
                )
                if r.status_code == 200:
                    colab_online = True
                    gpu_info = r.json()
        except Exception:
            colab_online = False

    return {
        "status": "ok",
        "colab_configured": bool(colab_url),
        "colab_online": colab_online,
        "colab_url": colab_url,
        "gpu_info": gpu_info,
        "allowed_exports": sorted(ALLOWED_EXPORT_FORMATS),
    }


@app.post("/api/config/colab-url")
async def set_colab_url(body: ColabUrlBody) -> dict[str, Any]:
    url = body.colab_url.strip().rstrip("/")
    os.environ["COLAB_GPU_URL"] = url
    env_path = ROOT_DIR / ".env"
    if env_path.exists():
        lines = env_path.read_text(encoding="utf-8").splitlines()
        updated = False
        new_lines = []
        for line in lines:
            if line.startswith("COLAB_GPU_URL="):
                new_lines.append(f"COLAB_GPU_URL={url}")
                updated = True
            else:
                new_lines.append(line)
        if not updated:
            new_lines.insert(0, f"COLAB_GPU_URL={url}")
        env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    return await health_check()


@app.post("/api/generate/preview-2d")
async def generate_preview_2d(
    prompt: str = Form(...),
    pose: str = Form("A-Pose"),
) -> JSONResponse:
    colab_url = get_colab_url()
    if not colab_url:
        raise HTTPException(status_code=503, detail="COLAB_GPU_URL is not configured.")
    async with httpx.AsyncClient(timeout=60.0) as client:
        r = await client.post(
            f"{colab_url}/generate/preview-2d",
            data={"prompt": prompt, "pose": pose},
            headers={"ngrok-skip-browser-warning": "true"},
        )
        if r.status_code >= 400:
            raise HTTPException(status_code=r.status_code, detail=r.text[:300])
        return JSONResponse(r.json())


@app.get("/api/local-jobs/{local_job_id}")
def get_local_job(local_job_id: str) -> dict[str, Any]:
    job = LOCAL_JOBS.get(local_job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@app.post("/api/generate/image-to-3d")
async def generate_image_to_3d(
    image: UploadFile = File(...),
    name: str = Form(""),
    resolution: str = Form("High"),
    low_poly: bool = Form(False),
    target_faces: int = Form(35000),
    split_parts: bool = Form(False),
    texture: bool = Form(True),
    texture_res: str = Form("4K"),
    pose: str = Form("A-Pose"),
    async_mode: bool = Form(False),
) -> dict[str, Any]:
    img_bytes = await image.read()
    if not img_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")

    settings = {
        "resolution": resolution,
        "low_poly": low_poly,
        "target_faces": target_faces,
        "split_parts": split_parts,
        "texture": texture,
        "texture_res": texture_res,
        "pose": pose,
    }
    asset_name = name.strip() or Path(image.filename or "image_3d").stem
    colab_data = {
        "resolution": resolution,
        "texture": str(texture).lower(),
        "texture_res": texture_res,
        "pose": pose,
    }
    colab_files = {"image": (image.filename or "input.png", img_bytes, image.content_type or "image/png")}

    if async_mode:
        local_job_id = uuid.uuid4().hex[:12]
        LOCAL_JOBS[local_job_id] = {
            "job_id": local_job_id,
            "status": "running",
            "progress": 5,
            "stage": "Starting Image-to-3D job...",
            "error": None,
            "model": None,
            "auto_download_url": None,
        }
        asyncio.create_task(
            _run_local_generation_job(
                local_job_id, "/generate/image-to-3d", colab_data, colab_files, asset_name, "image-to-3d", "", settings
            )
        )
        return {"job_id": local_job_id}

    glb_bytes = await _forward_to_colab("/generate/image-to-3d", data=colab_data, files=colab_files)
    meta = _finalize_saved_glb(glb_bytes, asset_name, "image-to-3d", "", settings)
    return {
        "model": meta,
        "auto_download_url": f"/api/models/{meta['id']}/file?variant=high&download=1",
    }


@app.post("/api/generate/text-to-3d")
async def generate_text_to_3d(
    prompt: str = Form(...),
    name: str = Form(""),
    resolution: str = Form("High"),
    low_poly: bool = Form(False),
    target_faces: int = Form(35000),
    split_parts: bool = Form(False),
    texture: bool = Form(True),
    texture_res: str = Form("4K"),
    pose: str = Form("A-Pose"),
    async_mode: bool = Form(False),
) -> dict[str, Any]:
    if not prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt cannot be empty.")

    settings = {
        "resolution": resolution,
        "low_poly": low_poly,
        "target_faces": target_faces,
        "split_parts": split_parts,
        "texture": texture,
        "texture_res": texture_res,
        "pose": pose,
    }
    asset_name = name.strip() or prompt.strip()[:36]
    colab_data = {
        "prompt": prompt,
        "resolution": resolution,
        "texture": str(texture).lower(),
        "texture_res": texture_res,
        "pose": pose,
    }

    if async_mode:
        local_job_id = uuid.uuid4().hex[:12]
        LOCAL_JOBS[local_job_id] = {
            "job_id": local_job_id,
            "status": "running",
            "progress": 5,
            "stage": "Starting Text-to-3D job...",
            "error": None,
            "model": None,
            "auto_download_url": None,
        }
        asyncio.create_task(
            _run_local_generation_job(
                local_job_id, "/generate/text-to-3d", colab_data, None, asset_name, "text-to-3d", prompt.strip(), settings
            )
        )
        return {"job_id": local_job_id}

    glb_bytes = await _forward_to_colab("/generate/text-to-3d", data=colab_data)
    meta = _finalize_saved_glb(glb_bytes, asset_name, "text-to-3d", prompt.strip(), settings)
    return {
        "model": meta,
        "auto_download_url": f"/api/models/{meta['id']}/file?variant=high&download=1",
    }


@app.post("/api/models/upload")
async def upload_model(file: UploadFile = File(...)) -> dict[str, Any]:
    ext = Path(file.filename or "").suffix.lower().lstrip(".")
    if ext not in ALLOWED_EXPORT_FORMATS:
        raise HTTPException(
            status_code=400,
            detail="Only .glb, .fbx, and .obj model uploads are supported.",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    base_name = Path(file.filename or "uploaded_asset").stem
    model_id = f"{_slugify(base_name)}_{uuid.uuid4().hex[:8]}"
    mdir = MODELS_DIR / model_id
    mdir.mkdir(parents=True, exist_ok=True)

    tmp_in = mdir / f"upload_source.{ext}"
    tmp_in.write_bytes(raw_bytes)
    raw_glb = mdir / "raw_high.glb"
    active_glb = mdir / "model.glb"

    try:
        ensure_glb(tmp_in, raw_glb)
    except Exception as exc:
        shutil.rmtree(mdir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Failed to parse 3D model: {exc}") from exc
    finally:
        if tmp_in.exists():
            tmp_in.unlink()

    active_glb.write_bytes(raw_glb.read_bytes())
    raw_stats = inspect_mesh_stats(raw_glb)
    meta = {
        "id": model_id,
        "name": base_name,
        "source": "upload",
        "prompt": "",
        "settings": {"original_format": ext},
        "created_at": datetime.now(timezone.utc).isoformat(),
        "raw_faces": raw_stats["faces"],
        "raw_vertices": raw_stats["vertices"],
        **raw_stats,
    }
    _save_meta(model_id, meta)
    return {"model": _refresh_meta_from_disk(model_id)}


@app.get("/api/models")
def list_models() -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    for entry in MODELS_DIR.iterdir():
        if not entry.is_dir():
            continue
        meta_file = entry / "meta.json"
        if not meta_file.exists():
            continue
        try:
            items.append(json.loads(meta_file.read_text(encoding="utf-8")))
        except Exception:
            continue
    items.sort(key=lambda m: m.get("created_at", ""), reverse=True)
    return {"models": items}


@app.get("/api/models/{model_id}")
def get_model(model_id: str) -> dict[str, Any]:
    return {"model": _refresh_meta_from_disk(model_id)}


@app.get("/api/models/{model_id}/file")
def get_model_file(
    model_id: str,
    variant: str = Query("active"),
    download: int = Query(0),
) -> FileResponse:
    meta = _load_meta(model_id)
    mdir = _model_dir(model_id)
    target = mdir / ("raw_high.glb" if variant == "high" else "model.glb")
    if not target.exists():
        target = mdir / "model.glb"
    if not target.exists():
        raise HTTPException(status_code=404, detail="GLB file missing on disk.")

    suffix = "_high_poly" if variant == "high" else ""
    filename = f"{_slugify(meta.get('name', model_id))}{suffix}.glb"
    headers = (
        {"Content-Disposition": f'attachment; filename="{filename}"'}
        if download
        else {}
    )
    return FileResponse(target, media_type="model/gltf-binary", headers=headers)


@app.post("/api/models/{model_id}/split")
def split_model(model_id: str) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    active_glb = mdir / "model.glb"
    if not active_glb.exists():
        raise HTTPException(status_code=404, detail="Model GLB not found.")
    split_parts_glb(active_glb, active_glb)
    return {"model": _refresh_meta_from_disk(model_id)}


@app.post("/api/models/{model_id}/decimate")
def decimate_model(model_id: str, body: DecimateBody) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    raw_glb = mdir / "raw_high.glb"
    active_glb = mdir / "model.glb"
    source = raw_glb if raw_glb.exists() else active_glb
    if not source.exists():
        raise HTTPException(status_code=404, detail="Model GLB not found.")
    decimate_glb(source, active_glb, target_faces=body.target_faces)
    return {"model": _refresh_meta_from_disk(model_id)}


@app.post("/api/models/{model_id}/restore-high")
def restore_high_poly(model_id: str) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    raw_glb = mdir / "raw_high.glb"
    active_glb = mdir / "model.glb"
    if not raw_glb.exists():
        raise HTTPException(status_code=404, detail="Original high-poly GLB not found.")
    active_glb.write_bytes(raw_glb.read_bytes())
    return {"model": _refresh_meta_from_disk(model_id)}


@app.post("/api/models/{model_id}/normalize")
def normalize_model(model_id: str, body: NormalizeBody) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    active_glb = mdir / "model.glb"
    if not active_glb.exists():
        raise HTTPException(status_code=404, detail="Model GLB not found.")
    normalize_glb(active_glb, active_glb, target_height=body.target_height)
    return {"model": _refresh_meta_from_disk(model_id)}


@app.post("/api/models/{model_id}/thumbnail")
async def save_thumbnail(model_id: str, request: Request) -> dict[str, Any]:
    mdir = _model_dir(model_id)
    if not (mdir / "meta.json").exists():
        raise HTTPException(status_code=404, detail="Model not found.")
    body = await request.body()
    if not body:
        raise HTTPException(status_code=400, detail="Empty thumbnail payload.")
    (mdir / "thumb.png").write_bytes(body)
    return {"model": _refresh_meta_from_disk(model_id)}


@app.get("/api/models/{model_id}/thumbnail")
def get_thumbnail(model_id: str) -> FileResponse:
    thumb = _model_dir(model_id) / "thumb.png"
    if not thumb.exists():
        raise HTTPException(status_code=404, detail="Thumbnail not found.")
    return FileResponse(thumb, media_type="image/png")


@app.get("/api/models/{model_id}/export")
def export_model(
    model_id: str,
    format: str = Query(..., description="Allowed formats: glb, fbx, obj"),
    variant: str = Query("active"),
) -> FileResponse:
    fmt = format.lower().strip().lstrip(".")
    if fmt not in ALLOWED_EXPORT_FORMATS:
        raise HTTPException(
            status_code=400,
            detail=f"Format '.{fmt}' is disabled. Only .glb, .fbx, and .obj are supported.",
        )

    meta = _load_meta(model_id)
    mdir = _model_dir(model_id)
    source = mdir / ("raw_high.glb" if variant == "high" else "model.glb")
    if not source.exists():
        source = mdir / "model.glb"
    if not source.exists():
        raise HTTPException(status_code=404, detail="Model GLB not found.")

    export_file = export_model_format(source, mdir / "exports", fmt)
    dl_name = f"{_slugify(meta.get('name', model_id))}.{fmt}"
    media_types = {
        "glb": "model/gltf-binary",
        "fbx": "application/octet-stream",
        "obj": "text/plain; charset=utf-8",
    }
    return FileResponse(
        export_file,
        media_type=media_types[fmt],
        filename=dl_name,
    )


@app.delete("/api/models/{model_id}")
def delete_model(model_id: str) -> dict[str, str]:
    mdir = _model_dir(model_id)
    if not mdir.exists():
        raise HTTPException(status_code=404, detail="Model not found.")
    shutil.rmtree(mdir, ignore_errors=True)
    return {"deleted": model_id}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host=os.getenv("BACKEND_HOST", "127.0.0.1"),
        port=int(os.getenv("BACKEND_PORT", "8000")),
        reload=True,
    )
