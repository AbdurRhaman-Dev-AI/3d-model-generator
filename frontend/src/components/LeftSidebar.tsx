import React, { useRef, useState } from 'react';
import { ImagePlus, Sparkles, Type, Upload, Wand2 } from 'lucide-react';
import { preview2dConcept } from '../api';
import type {
  GenerationMode,
  PoseOption,
  ResolutionOption,
  TextureResOption,
} from '../types';

export interface GenerateFormValues {
  mode: GenerationMode;
  imageFile: File | null;
  prompt: string;
  name: string;
  resolution: ResolutionOption;
  lowPoly: boolean;
  targetFaces: number;
  splitParts: boolean;
  texture: boolean;
  textureRes: TextureResOption;
  pose: PoseOption;
}

interface LeftSidebarProps {
  isGenerating: boolean;
  generationProgress: number;
  colabOnline: boolean;
  onGenerate: (values: GenerateFormValues) => void;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  isGenerating,
  generationProgress,
  colabOnline,
  onGenerate,
}) => {
  const [mode, setMode] = useState<GenerationMode>('image-to-3d');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>('');
  const [prompt, setPrompt] = useState<string>('');
  const [name, setName] = useState<string>('');
  const [resolution, setResolution] = useState<ResolutionOption>('High');
  const [lowPoly, setLowPoly] = useState<boolean>(false);
  const [targetFaces, setTargetFaces] = useState<number>(35000);
  const [splitParts, setSplitParts] = useState<boolean>(false);
  const [texture, setTexture] = useState<boolean>(true);
  const [textureRes, setTextureRes] = useState<TextureResOption>('4K');
  const [pose, setPose] = useState<PoseOption>('A-Pose');

  const [preview2dLoading, setPreview2dLoading] = useState(false);
  const [preview2dDataUrl, setPreview2dDataUrl] = useState('');
  const [preview2dError, setPreview2dError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = () => setImagePreview(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handlePreview2d = async () => {
    if (!prompt.trim()) return;
    setPreview2dLoading(true);
    setPreview2dError('');
    try {
      const res = await preview2dConcept(prompt.trim(), pose);
      setPreview2dDataUrl(`data:image/png;base64,${res.image_base64}`);
    } catch (err) {
      setPreview2dError(err instanceof Error ? err.message : 'Failed to preview 2D concept.');
    } finally {
      setPreview2dLoading(false);
    }
  };

  const canSubmit =
    !isGenerating &&
    ((mode === 'image-to-3d' && imageFile !== null) ||
      (mode === 'text-to-3d' && prompt.trim().length > 2));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onGenerate({
      mode,
      imageFile,
      prompt: prompt.trim(),
      name: name.trim(),
      resolution,
      lowPoly,
      targetFaces,
      splitParts,
      texture,
      textureRes,
      pose,
    });
  };

  return (
    <aside className="w-80 shrink-0 h-full bg-[#13151c] border-r border-[#252936] flex flex-col">
      {/* Mode Switcher */}
      <div className="p-3 border-b border-[#252936]">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#0c0d11] p-1 border border-[#252936]">
          <button
            type="button"
            onClick={() => setMode('image-to-3d')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition ${
              mode === 'image-to-3d'
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Image-to-3D
          </button>
          <button
            type="button"
            onClick={() => setMode('text-to-3d')}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition ${
              mode === 'text-to-3d'
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            Text-to-3D
          </button>
        </div>
      </div>

      {/* Controls Form */}
      <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* Image or Text Input */}
        {mode === 'image-to-3d' ? (
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Reference Image
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFilePick(e.dataTransfer.files[0]);
              }}
              className="group relative flex flex-col items-center justify-center rounded-xl border border-dashed border-[#343a4d] bg-[#0c0d11] hover:border-emerald-500/70 transition cursor-pointer overflow-hidden min-h-[155px]"
            >
              {imagePreview ? (
                <>
                  <img
                    src={imagePreview}
                    alt="Reference preview"
                    className="max-h-44 w-full object-contain p-2"
                  />
                  <span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] text-slate-200">
                    Click to replace
                  </span>
                </>
              ) : (
                <div className="p-4 text-center">
                  <Upload className="w-7 h-7 text-slate-500 group-hover:text-emerald-400 mx-auto mb-2 transition" />
                  <p className="text-xs font-medium text-slate-300">Drop 2D image or click</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">PNG, JPG, WEBP</p>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0])}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              3D Asset Prompt
            </label>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. Tactical cyber-armored special forces soldier with helmet and chest rig, clean studio lighting..."
              className="w-full rounded-xl border border-[#252936] bg-[#0c0d11] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={preview2dLoading || !prompt.trim()}
                onClick={handlePreview2d}
                className="flex items-center gap-1.5 rounded-lg border border-[#2d3344] bg-[#1a1d26] hover:bg-[#222633] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 disabled:opacity-40 transition"
              >
                <Sparkles className="w-3 h-3 text-cyan-400" />
                {preview2dLoading ? 'Generating 2D...' : 'Preview 2D Concept'}
              </button>
              <span className="text-[10px] text-slate-500">White-BG auto-injected</span>
            </div>
            {preview2dError && <p className="text-[11px] text-rose-400">{preview2dError}</p>}
            {preview2dDataUrl && (
              <div className="rounded-xl border border-[#252936] bg-[#0c0d11] p-1.5">
                <img
                  src={preview2dDataUrl}
                  alt="2D Concept Preview"
                  className="max-h-36 w-full object-contain rounded-lg"
                />
              </div>
            )}
          </div>
        )}

        {/* Asset Name */}
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            Asset Name (Optional)
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Auto-named from prompt/file"
            className="w-full rounded-xl border border-[#252936] bg-[#0c0d11] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Resolution */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Mesh Resolution
            </label>
            <span className="text-[10px] text-emerald-400">Max Quality Default</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(['Standard', 'High'] as ResolutionOption[]).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setResolution(opt)}
                className={`py-1.5 rounded-lg text-xs font-medium border transition ${
                  resolution === opt
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                    : 'border-[#252936] bg-[#0c0d11] text-slate-400 hover:text-white'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Pose */}
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            Pose
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(['A-Pose', 'T-Pose', 'Custom'] as PoseOption[]).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setPose(opt)}
                className={`py-1.5 rounded-lg text-xs font-medium border transition ${
                  pose === opt
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                    : 'border-[#252936] bg-[#0c0d11] text-slate-400 hover:text-white'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Toggles card */}
        <div className="rounded-xl border border-[#252936] bg-[#0c0d11] p-3 space-y-3">
          {/* Texture + 2K/4K */}
          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-xs font-medium text-slate-200">PBR Texture</span>
              <input
                type="checkbox"
                checked={texture}
                onChange={(e) => setTexture(e.target.checked)}
                className="accent-emerald-500 w-4 h-4"
              />
            </label>
            {texture && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-slate-400">Texture Resolution</span>
                <div className="flex gap-1">
                  {(['2K', '4K'] as TextureResOption[]).map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setTextureRes(res)}
                      className={`px-2.5 py-0.5 rounded text-[11px] font-semibold border transition ${
                        textureRes === res
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                          : 'border-[#252936] bg-[#13151c] text-slate-400'
                      }`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="h-px bg-[#202430]" />

          {/* Split Parts */}
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <span className="text-xs font-medium text-slate-200 block">Split Parts</span>
              <span className="text-[10px] text-slate-500">Separate disconnected sub-meshes</span>
            </div>
            <input
              type="checkbox"
              checked={splitParts}
              onChange={(e) => setSplitParts(e.target.checked)}
              className="accent-emerald-500 w-4 h-4"
            />
          </label>

          <div className="h-px bg-[#202430]" />

          {/* Add Low-Poly */}
          <div className="space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="text-xs font-medium text-slate-200 block">Add Low-Poly</span>
                <span className="text-[10px] text-slate-500">
                  Full high-poly still auto-downloads
                </span>
              </div>
              <input
                type="checkbox"
                checked={lowPoly}
                onChange={(e) => setLowPoly(e.target.checked)}
                className="accent-emerald-500 w-4 h-4"
              />
            </label>
            {lowPoly && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-slate-400">Target Tris</span>
                <div className="flex gap-1">
                  {[20000, 35000, 50000].map((tris) => (
                    <button
                      key={tris}
                      type="button"
                      onClick={() => setTargetFaces(tris)}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition ${
                        targetFaces === tris
                          ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                          : 'border-[#252936] bg-[#13151c] text-slate-400'
                      }`}
                    >
                      {tris / 1000}k
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </form>

      {/* Primary Generate CTA */}
      <div className="p-3.5 border-t border-[#252936] bg-[#111319]">
        {!colabOnline && (
          <p className="text-[11px] text-amber-400 mb-2">
            Connect Colab T4 GPU URL in the top bar before generating.
          </p>
        )}
        <button
          type="button"
          disabled={!canSubmit}
          onClick={handleSubmit}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-[#232735] disabled:text-slate-500 text-slate-950 font-bold text-sm py-3 shadow-lg shadow-emerald-500/10 transition"
        >
          <Wand2 className="w-4 h-4" />
          {isGenerating ? `Generating... ${generationProgress}%` : 'Generate 3D Model'}
        </button>
        <p className="mt-1.5 text-center text-[10px] text-slate-500">
          Auto-saves to disk &amp; auto-downloads full high-quality .GLB
        </p>
      </div>
    </aside>
  );
};
