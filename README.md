# Forge3D Studio — Self-Hosted AI 3D Asset Studio

Self-hosted Meshy-inspired 3D asset generation and editing studio. Heavy 3D AI inference (`Hunyuan3D-2`, `rembg`, `Real-ESRGAN` 4K texture upscaling) runs remotely on a free **Google Colab T4 GPU**, while the dark-mode Three.js studio UI, local auto-saving, mesh splitting, polycount decimation, and `.glb`/`.fbx`/`.obj` exports run locally.

## Directory Structure
- `frontend/` — React + TypeScript + Tailwind + Three.js (`@react-three/fiber`, `@react-three/drei`) 3-column studio
- `backend/` — Local FastAPI server, `trimesh` part splitter, decimation, FBX/OBJ/GLB exporter, and auto-save library
- `backend/generated_models/` — Auto-saved full high-quality `.glb` assets, decimated variants, thumbnails, and metadata
- `colab/colab_3d_server.ipynb` — Google Colab T4 GPU server notebook (`Hunyuan3D-2` + `rembg` + `Real-ESRGAN` + `cloudflared`/`pyngrok`)

## Quick Start
1. **Remote GPU Worker:** Upload `colab/colab_3d_server.ipynb` to Google Colab, set **Runtime -> T4 GPU**, run Cells 1–4, and copy the printed `COLAB_GPU_URL`.
2. **Local Studio:** Paste `COLAB_GPU_URL` into `.env` (or directly in the top bar of the Studio UI), then run `start_studio.bat`:
   - Backend API: `http://127.0.0.1:8000`
   - Studio UI: `http://localhost:5174` (or `5173` if free)
3. **Auto-Download High-Quality GLB:** Every generated 3D model automatically saves `raw_high.glb` locally and triggers an immediate browser download of the full high-quality `.glb` file.
