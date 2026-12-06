import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, Link2, RefreshCw } from 'lucide-react';
import {
  decimateModel,
  deleteModel,
  fetchHealth,
  fetchModels,
  generateImageTo3d,
  generateTextTo3d,
  normalizeModel,
  restoreHighPoly,
  splitModelParts,
  triggerBrowserDownload,
  updateColabUrl,
  uploadModelFile,
} from './api';
import { LeftSidebar, type GenerateFormValues } from './components/LeftSidebar';
import { RightGallery } from './components/RightGallery';
import { Viewport3D } from './components/Viewport3D';
import type { HealthStatus, ModelMetadata } from './types';

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [colabInput, setColabInput] = useState('');
  const [models, setModels] = useState<ModelMetadata[]>([]);
  const [activeModel, setActiveModel] = useState<ModelMetadata | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [generationStage, setGenerationStage] = useState('');
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);

  const showToast = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ text, kind });
    setTimeout(() => setToast(null), 5000);
  };

  const refreshHealth = useCallback(async () => {
    try {
      const h = await fetchHealth();
      setHealth(h);
      if (h.colab_url) setColabInput(h.colab_url);
    } catch {
      setHealth(null);
    }
  }, []);

  const refreshModels = useCallback(async (selectId?: string) => {
    try {
      const list = await fetchModels();
      setModels(list);
      if (selectId) {
        const found = list.find((m) => m.id === selectId);
        if (found) setActiveModel(found);
      } else if (list.length > 0) {
        setActiveModel((prev) => {
          if (prev) return list.find((m) => m.id === prev.id) ?? list[0];
          return list[0];
        });
      }
    } catch {
      // backend starting up
    }
  }, []);

  useEffect(() => {
    refreshHealth();
    refreshModels();
    const timer = setInterval(refreshHealth, 15000);
    return () => clearInterval(timer);
  }, [refreshHealth, refreshModels]);

  const handleSaveColabUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const next = await updateColabUrl(colabInput);
      setHealth(next);
      showToast(
        next.colab_online
          ? 'Connected to Colab GPU Worker!'
          : 'Saved Colab URL (worker not responding yet).'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update Colab URL', 'err');
    }
  };

  const handleGenerate = async (values: GenerateFormValues) => {
    setIsGenerating(true);
    setGenerationProgress(5);
    setGenerationStage('Uploading to Colab T4 GPU...');
    const onProgress = (prog: number, stage: string) => {
      setGenerationProgress(prog);
      setGenerationStage(stage);
    };
    try {
      const res =
        values.mode === 'image-to-3d' && values.imageFile
          ? await generateImageTo3d(
              {
                image: values.imageFile,
                name: values.name,
                resolution: values.resolution,
                lowPoly: values.lowPoly,
                targetFaces: values.targetFaces,
                splitParts: values.splitParts,
                texture: values.texture,
                textureRes: values.textureRes,
                pose: values.pose,
              },
              onProgress
            )
          : await generateTextTo3d(
              {
                prompt: values.prompt,
                name: values.name,
                resolution: values.resolution,
                lowPoly: values.lowPoly,
                targetFaces: values.targetFaces,
                splitParts: values.splitParts,
                texture: values.texture,
                textureRes: values.textureRes,
                pose: values.pose,
              },
              onProgress
            );

      setGenerationProgress(100);
      // Auto-download full high-quality .GLB immediately upon creation
      triggerBrowserDownload(res.auto_download_url, `${res.model.name}_high_poly.glb`);
      await refreshModels(res.model.id);
      setActiveModel(res.model);
      showToast(`Generated "${res.model.name}" — saved locally & auto-downloading full .GLB!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '3D Generation failed', 'err');
    } finally {
      setIsGenerating(false);
      setGenerationProgress(0);
      setGenerationStage('');
    }
  };

  const handleUpload = async (file: File) => {
    try {
      const uploaded = await uploadModelFile(file);
      await refreshModels(uploaded.id);
      setActiveModel(uploaded);
      showToast(`Imported "${uploaded.name}" into studio library.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed', 'err');
    }
  };

  const handleSplit = async (id: string) => {
    try {
      const updated = await splitModelParts(id);
      await refreshModels(updated.id);
      setActiveModel(updated);
      showToast(`Split into ${updated.part_count} selectable sub-parts.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Split failed', 'err');
    }
  };

  const handleDecimate = async (id: string) => {
    try {
      const updated = await decimateModel(id, 35000);
      await refreshModels(updated.id);
      setActiveModel(updated);
      showToast(`Decimated to ${updated.faces.toLocaleString()} triangles (raw high-poly preserved).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Decimation failed', 'err');
    }
  };

  const handleRestoreHigh = async (id: string) => {
    try {
      const updated = await restoreHighPoly(id);
      await refreshModels(updated.id);
      setActiveModel(updated);
      showToast(`Restored original full high-poly (${updated.faces.toLocaleString()} tris).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Restore failed', 'err');
    }
  };

  const handleNormalize = async (id: string) => {
    try {
      const updated = await normalizeModel(id);
      await refreshModels(updated.id);
      setActiveModel(updated);
      showToast('Centered & grounded model at Y=0 (1.8m game-ready scale).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Normalize failed', 'err');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteModel(id);
      if (activeModel?.id === id) setActiveModel(null);
      await refreshModels();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'err');
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0c0d11] text-slate-100 overflow-hidden">
      {/* Top Studio Header */}
      <header className="h-12 shrink-0 border-b border-[#252936] bg-[#101218] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 font-black text-xs">
            F3D
          </div>
          <div>
            <span className="text-sm font-bold tracking-tight text-white">Forge3D Studio</span>
            <span className="ml-2 rounded bg-[#1a1d26] border border-[#252936] px-1.5 py-0.5 text-[10px] text-slate-400">
              Self-Hosted Meshy Workspace
            </span>
          </div>
        </div>

        {/* Colab Tunnel Connector */}
        <form onSubmit={handleSaveColabUrl} className="flex items-center gap-2 flex-1 max-w-xl">
          <div className="relative flex-1">
            <Link2 className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              value={colabInput}
              onChange={(e) => setColabInput(e.target.value)}
              placeholder="Paste Google Colab tunnel URL (e.g. https://xxxx.trycloudflare.com)"
              className="w-full rounded-lg border border-[#252936] bg-[#0c0d11] pl-8 pr-3 py-1 text-xs text-slate-200 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#1d212d] hover:bg-[#282e3f] border border-[#30374b] px-3 py-1 text-xs font-medium text-slate-200 transition"
          >
            Connect GPU
          </button>
        </form>

        {/* Live Status Pill */}
        <div className="flex items-center gap-2">
          <div
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border ${
              health?.colab_online
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            {health?.colab_online
              ? `Colab T4 Online${health.gpu_info?.gpu_name ? ` (${health.gpu_info.gpu_name})` : ''}`
              : 'Colab GPU Offline'}
          </div>
          <button
            type="button"
            onClick={refreshHealth}
            className="p-1.5 rounded-lg border border-[#252936] bg-[#161922] text-slate-400 hover:text-white transition"
            title="Refresh backend & Colab status"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main 3-Column Studio Body */}
      <main className="flex-1 flex min-h-0">
        <LeftSidebar
          isGenerating={isGenerating}
          generationProgress={generationProgress}
          colabOnline={Boolean(health?.colab_online)}
          onGenerate={handleGenerate}
        />

        <Viewport3D
          model={activeModel}
          isGenerating={isGenerating}
          generationProgress={generationProgress}
          generationStage={generationStage}
          onSplitParts={handleSplit}
          onDecimate={handleDecimate}
          onRestoreHigh={handleRestoreHigh}
          onNormalize={handleNormalize}
          onThumbnailSaved={() => refreshModels(activeModel?.id)}
        />

        <RightGallery
          models={models}
          activeModelId={activeModel?.id ?? null}
          onSelectModel={(m) => setActiveModel(m)}
          onUploadModel={handleUpload}
          onDeleteModel={handleDelete}
        />
      </main>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-50 rounded-xl px-4 py-2 text-xs font-medium shadow-2xl border ${
            toast.kind === 'err'
              ? 'bg-rose-950/95 border-rose-500/50 text-rose-200'
              : 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
