import type { ExportFormat, HealthStatus, ModelMetadata } from './types';

const API_BASE = '/api';

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      msg = body.detail || body.error || msg;
    } catch {
      const text = await res.text();
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function fetchHealth(): Promise<HealthStatus> {
  const res = await fetch(`${API_BASE}/health`);
  return handleJson<HealthStatus>(res);
}

export async function updateColabUrl(colabUrl: string): Promise<HealthStatus> {
  const res = await fetch(`${API_BASE}/config/colab-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ colab_url: colabUrl }),
  });
  return handleJson<HealthStatus>(res);
}

export async function fetchModels(): Promise<ModelMetadata[]> {
  const res = await fetch(`${API_BASE}/models`);
  const data = await handleJson<{ models: ModelMetadata[] }>(res);
  return data.models;
}

export async function preview2dConcept(
  prompt: string,
  pose: string
): Promise<{ image_base64: string }> {
  const fd = new FormData();
  fd.append('prompt', prompt);
  fd.append('pose', pose);
  const res = await fetch(`${API_BASE}/generate/preview-2d`, {
    method: 'POST',
    body: fd,
  });
  return handleJson<{ image_base64: string }>(res);
}

export interface GenerateResponse {
  model: ModelMetadata;
  auto_download_url: string;
}

export type ProgressCallback = (progress: number, stage: string) => void;

async function pollLocalJob(
  jobId: string,
  onProgress?: ProgressCallback
): Promise<GenerateResponse> {
  for (;;) {
    await new Promise((r) => setTimeout(r, 800));
    const res = await fetch(`${API_BASE}/local-jobs/${jobId}`);
    const data = await handleJson<{
      status: 'running' | 'completed' | 'failed';
      progress: number;
      stage: string;
      error?: string | null;
      model?: ModelMetadata | null;
      auto_download_url?: string | null;
    }>(res);

    onProgress?.(data.progress ?? 0, data.stage ?? 'Generating...');
    if (data.status === 'failed') {
      throw new Error(data.error || '3D generation failed.');
    }
    if (data.status === 'completed' && data.model && data.auto_download_url) {
      return { model: data.model, auto_download_url: data.auto_download_url };
    }
  }
}

export async function generateImageTo3d(
  params: {
    image: File;
    name: string;
    resolution: string;
    lowPoly: boolean;
    targetFaces: number;
    splitParts: boolean;
    texture: boolean;
    textureRes: string;
    pose: string;
  },
  onProgress?: ProgressCallback
): Promise<GenerateResponse> {
  const fd = new FormData();
  fd.append('image', params.image);
  fd.append('name', params.name);
  fd.append('resolution', params.resolution);
  fd.append('low_poly', String(params.lowPoly));
  fd.append('target_faces', String(params.targetFaces));
  fd.append('split_parts', String(params.splitParts));
  fd.append('texture', String(params.texture));
  fd.append('texture_res', params.textureRes);
  fd.append('pose', params.pose);
  fd.append('async_mode', 'true');

  const res = await fetch(`${API_BASE}/generate/image-to-3d`, {
    method: 'POST',
    body: fd,
  });
  const started = await handleJson<{ job_id: string }>(res);
  onProgress?.(5, 'Uploading to Colab T4 GPU...');
  return pollLocalJob(started.job_id, onProgress);
}

export async function generateTextTo3d(
  params: {
    prompt: string;
    name: string;
    resolution: string;
    lowPoly: boolean;
    targetFaces: number;
    splitParts: boolean;
    texture: boolean;
    textureRes: string;
    pose: string;
  },
  onProgress?: ProgressCallback
): Promise<GenerateResponse> {
  const fd = new FormData();
  fd.append('prompt', params.prompt);
  fd.append('name', params.name);
  fd.append('resolution', params.resolution);
  fd.append('low_poly', String(params.lowPoly));
  fd.append('target_faces', String(params.targetFaces));
  fd.append('split_parts', String(params.splitParts));
  fd.append('texture', String(params.texture));
  fd.append('texture_res', params.textureRes);
  fd.append('pose', params.pose);
  fd.append('async_mode', 'true');

  const res = await fetch(`${API_BASE}/generate/text-to-3d`, {
    method: 'POST',
    body: fd,
  });
  const started = await handleJson<{ job_id: string }>(res);
  onProgress?.(5, 'Generating white-BG 2D concept...');
  return pollLocalJob(started.job_id, onProgress);
}

export async function uploadModelFile(file: File): Promise<ModelMetadata> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch(`${API_BASE}/models/upload`, {
    method: 'POST',
    body: fd,
  });
  const data = await handleJson<{ model: ModelMetadata }>(res);
  return data.model;
}

export async function splitModelParts(modelId: string): Promise<ModelMetadata> {
  const res = await fetch(`${API_BASE}/models/${modelId}/split`, { method: 'POST' });
  const data = await handleJson<{ model: ModelMetadata }>(res);
  return data.model;
}

export async function decimateModel(
  modelId: string,
  targetFaces = 35000
): Promise<ModelMetadata> {
  const res = await fetch(`${API_BASE}/models/${modelId}/decimate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_faces: targetFaces }),
  });
  const data = await handleJson<{ model: ModelMetadata }>(res);
  return data.model;
}

export async function restoreHighPoly(modelId: string): Promise<ModelMetadata> {
  const res = await fetch(`${API_BASE}/models/${modelId}/restore-high`, { method: 'POST' });
  const data = await handleJson<{ model: ModelMetadata }>(res);
  return data.model;
}

export async function normalizeModel(modelId: string): Promise<ModelMetadata> {
  const res = await fetch(`${API_BASE}/models/${modelId}/normalize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_height: 1.8 }),
  });
  const data = await handleJson<{ model: ModelMetadata }>(res);
  return data.model;
}

export async function uploadThumbnailBlob(modelId: string, blob: Blob): Promise<void> {
  await fetch(`${API_BASE}/models/${modelId}/thumbnail`, {
    method: 'POST',
    body: blob,
  });
}

export async function deleteModel(modelId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/models/${modelId}`, { method: 'DELETE' });
  await handleJson<{ deleted: string }>(res);
}

export function getModelGlbUrl(modelId: string, variant: 'active' | 'high' = 'active'): string {
  return `${API_BASE}/models/${modelId}/file?variant=${variant}&t=${Date.now()}`;
}

export function getExportUrl(
  modelId: string,
  format: ExportFormat,
  variant: 'active' | 'high' = 'active'
): string {
  return `${API_BASE}/models/${modelId}/export?format=${format}&variant=${variant}`;
}

export function triggerBrowserDownload(url: string, filename?: string): void {
  const a = document.createElement('a');
  a.href = url;
  if (filename) a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 500);
}
