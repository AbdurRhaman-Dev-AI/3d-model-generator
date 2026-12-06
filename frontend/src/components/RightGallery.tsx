import React, { useMemo, useRef, useState } from 'react';
import { Box, Download, Search, Trash2, Upload } from 'lucide-react';
import { getModelGlbUrl, triggerBrowserDownload } from '../api';
import type { ModelMetadata } from '../types';

interface RightGalleryProps {
  models: ModelMetadata[];
  activeModelId: string | null;
  onSelectModel: (model: ModelMetadata) => void;
  onUploadModel: (file: File) => void;
  onDeleteModel: (id: string) => void;
}

export const RightGallery: React.FC<RightGalleryProps> = ({
  models,
  activeModelId,
  onSelectModel,
  onUploadModel,
  onDeleteModel,
}) => {
  const [search, setSearch] = useState('');
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.prompt.toLowerCase().includes(q) ||
        m.source.toLowerCase().includes(q)
    );
  }, [models, search]);

  return (
    <aside className="w-72 shrink-0 h-full bg-[#13151c] border-l border-[#252936] flex flex-col">
      <div className="p-3 border-b border-[#252936] space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Asset Gallery ({models.length})
          </h2>
          <button
            type="button"
            onClick={() => uploadInputRef.current?.click()}
            className="flex items-center gap-1 rounded-lg bg-[#1e222e] hover:bg-[#272d3d] border border-[#2f3548] px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 transition"
          >
            <Upload className="w-3 h-3" />
            Upload 3D
          </button>
          <input
            ref={uploadInputRef}
            type="file"
            accept=".glb,.fbx,.obj"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadModel(f);
              e.target.value = '';
            }}
          />
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved models..."
            className="w-full rounded-lg border border-[#252936] bg-[#0c0d11] pl-8 pr-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#252936] p-5 text-center mt-4">
            <Box className="w-7 h-7 text-slate-600 mx-auto mb-2" />
            <p className="text-xs text-slate-400">No saved models yet</p>
            <p className="text-[10px] text-slate-600 mt-1">
              Generated or uploaded .glb, .fbx, .obj assets appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {filtered.map((item) => {
              const isActive = item.id === activeModelId;
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectModel(item)}
                  className={`group relative rounded-xl border overflow-hidden cursor-pointer transition bg-[#1a1d26] ${
                    isActive
                      ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                      : 'border-[#252936] hover:border-[#3b4257]'
                  }`}
                >
                  <div className="aspect-square bg-[#0c0d11] flex items-center justify-center overflow-hidden">
                    {item.has_thumbnail ? (
                      <img
                        src={`/api/models/${item.id}/thumbnail?t=${item.faces}`}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Box className="w-7 h-7 text-slate-600 group-hover:text-emerald-400 transition" />
                    )}
                  </div>
                  <div className="p-2">
                    <p className="text-[11px] font-medium text-slate-200 truncate">{item.name}</p>
                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                      {(item.faces / 1000).toFixed(1)}k tris
                    </p>
                  </div>

                  {/* Quick Hover Actions: Download Full High-Poly GLB & Delete */}
                  <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 group-hover:opacity-100 transition">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerBrowserDownload(
                          getModelGlbUrl(item.id, 'high') + '&download=1',
                          `${item.name}_high_poly.glb`
                        );
                      }}
                      className="rounded-md bg-black/80 hover:bg-emerald-500 hover:text-slate-950 p-1 text-slate-200 transition"
                      title="Download full high-quality .GLB"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteModel(item.id);
                      }}
                      className="rounded-md bg-black/80 hover:bg-rose-500 p-1 text-slate-200 transition"
                      title="Delete saved model"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
