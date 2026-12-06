import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  Box,
  Download,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  Minimize2,
  RotateCw,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { getExportUrl, getModelGlbUrl, uploadThumbnailBlob } from '../api';
import type { ExportFormat, ModelMetadata, ShadingMode } from '../types';

interface LoadedAssetProps {
  model: ModelMetadata;
  glbUrl: string;
  shading: ShadingMode;
  autoRotate: boolean;
  hiddenParts: Set<string>;
  selectedPart: string | null;
  onPartsDiscovered: (names: string[]) => void;
  onThumbnailCaptured: () => void;
}

const LoadedAsset: React.FC<LoadedAssetProps> = ({
  model,
  glbUrl,
  shading,
  autoRotate,
  hiddenParts,
  selectedPart,
  onPartsDiscovered,
  onThumbnailCaptured,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const [sceneObj, setSceneObj] = useState<THREE.Object3D | null>(null);
  const originalMatsRef = useRef<Map<THREE.Mesh, THREE.Material | THREE.Material[]>>(new Map());
  const clayMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#b8c0cc',
        roughness: 0.42,
        metalness: 0.08,
      }),
    []
  );
  const wireMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#34d399',
        wireframe: true,
      }),
    []
  );
  const highlightMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#10b981',
        emissive: '#065f46',
        emissiveIntensity: 0.5,
        roughness: 0.35,
        metalness: 0.2,
      }),
    []
  );

  const { gl, camera, scene } = useThree();

  useEffect(() => {
    let cancelled = false;
    const loader = new GLTFLoader();
    loader.load(
      glbUrl,
      (gltf) => {
        if (cancelled) return;
        const root = gltf.scene;
        originalMatsRef.current.clear();

        // Normalize view scale into ~2.2 unit studio stage while preserving aspect
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const fitScale = 2.0 / maxDim;
        root.scale.setScalar(fitScale);
        root.position.set(-center.x * fitScale, -box.min.y * fitScale, -center.z * fitScale);

        const partNames: string[] = [];
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            originalMatsRef.current.set(obj, obj.material);
            const label = obj.name || obj.parent?.name || `Part_${partNames.length + 1}`;
            if (!partNames.includes(label)) partNames.push(label);
          }
        });

        setSceneObj(root);
        onPartsDiscovered(partNames);

        // Capture thumbnail after React commits sceneObj and studio Lightformers render
        if (!model.has_thumbnail) {
          setTimeout(() => {
            if (cancelled) return;
            gl.render(scene, camera);
            gl.domElement.toBlob(async (blob) => {
              if (blob && !cancelled) {
                try {
                  await uploadThumbnailBlob(model.id, blob);
                  onThumbnailCaptured();
                } catch {
                  // ignore thumbnail upload errors
                }
              }
            }, 'image/png');
          }, 450);
        }
      },
      undefined,
      (err) => {
        console.error('Failed to load GLB:', err);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [glbUrl, model.id, model.has_thumbnail, gl, camera, scene]);

  useEffect(() => {
    if (!sceneObj) return;
    sceneObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const partLabel = obj.name || obj.parent?.name || '';
      obj.visible = !hiddenParts.has(partLabel);

      if (selectedPart && partLabel === selectedPart && shading !== 'wireframe') {
        obj.material = highlightMat;
      } else if (shading === 'clay') {
        obj.material = clayMat;
      } else if (shading === 'wireframe') {
        obj.material = wireMat;
      } else {
        const orig = originalMatsRef.current.get(obj);
        if (orig) obj.material = orig;
      }
    });
  }, [sceneObj, shading, hiddenParts, selectedPart, clayMat, wireMat, highlightMat]);

  useFrame((_, delta) => {
    if (autoRotate && groupRef.current) {
      groupRef.current.rotation.y += delta * 0.55;
    }
  });

  if (!sceneObj) return null;
  return (
    <group ref={groupRef}>
      <primitive object={sceneObj} />
    </group>
  );
};

interface Viewport3DProps {
  model: ModelMetadata | null;
  isGenerating: boolean;
  generationProgress: number;
  generationStage: string;
  onSplitParts: (id: string) => void;
  onDecimate: (id: string) => void;
  onRestoreHigh: (id: string) => void;
  onNormalize: (id: string) => void;
  onThumbnailSaved: () => void;
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  model,
  isGenerating,
  generationProgress,
  generationStage,
  onSplitParts,
  onDecimate,
  onRestoreHigh,
  onNormalize,
  onThumbnailSaved,
}) => {
  const [shading, setShading] = useState<ShadingMode>('pbr');
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [showPartInspector, setShowPartInspector] = useState<boolean>(false);
  const [partNames, setPartNames] = useState<string[]>([]);
  const [hiddenParts, setHiddenParts] = useState<Set<string>>(new Set());
  const [selectedPart, setSelectedPart] = useState<string | null>(null);

  const glbUrl = useMemo(() => (model ? getModelGlbUrl(model.id, 'active') : ''), [model]);

  useEffect(() => {
    setHiddenParts(new Set());
    setSelectedPart(null);
  }, [model?.id]);

  const togglePartVisible = (name: string) => {
    setHiddenParts((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const formatBytes = (bytes?: number) => {
    if (!bytes) return '0 MB';
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <section className="relative flex-1 h-full bg-[#090a0e] overflow-hidden select-none">
      {/* Three.js Canvas */}
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}
        camera={{ position: [2.4, 1.8, 3.0], fov: 42, near: 0.05, far: 100 }}
      >
        <color attach="background" args={['#090a0e']} />
        <ambientLight intensity={0.45} />
        <directionalLight position={[4, 6, 4]} intensity={1.8} castShadow />
        <directionalLight position={[-4, 3, -3]} intensity={0.75} color="#a5f3fc" />
        <directionalLight position={[0, 2, -5]} intensity={0.6} color="#fcd34d" />

        {/* Offline procedural studio HDRI */}
        <Environment resolution={256} frames={1}>
          <Lightformer form="rect" intensity={2.2} position={[0, 5, 2]} scale={[6, 3, 1]} rotation={[Math.PI / 2, 0, 0]} />
          <Lightformer form="rect" intensity={1.4} position={[-5, 2, 0]} scale={[4, 4, 1]} rotation={[0, Math.PI / 2, 0]} color="#dbeafe" />
          <Lightformer form="rect" intensity={1.2} position={[5, 2, 0]} scale={[4, 4, 1]} rotation={[0, -Math.PI / 2, 0]} color="#fef3c7" />
        </Environment>

        <Grid
          infiniteGrid
          fadeDistance={16}
          fadeStrength={4}
          cellSize={0.5}
          sectionSize={2}
          cellColor="#1e2230"
          sectionColor="#2e3548"
        />

        {model && (
          <LoadedAsset
            model={model}
            glbUrl={glbUrl}
            shading={shading}
            autoRotate={autoRotate}
            hiddenParts={hiddenParts}
            selectedPart={selectedPart}
            onPartsDiscovered={setPartNames}
            onThumbnailCaptured={onThumbnailSaved}
          />
        )}

        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          target={[0, 0.9, 0]}
          minDistance={0.6}
          maxDistance={14}
        />
      </Canvas>

      {/* Top-Left Floating HUD */}
      <div className="pointer-events-none absolute top-4 left-4 flex flex-col gap-2">
        <div className="pointer-events-auto rounded-xl border border-[#252936] bg-[#13151c]/90 backdrop-blur-md px-3.5 py-2.5 text-xs shadow-xl min-w-[215px]">
          <div className="flex items-center justify-between gap-3 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              {model ? model.name : 'Studio Viewport'}
            </span>
            {model?.is_decimated ? (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                Low-Poly
              </span>
            ) : model ? (
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                Full High-Poly
              </span>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-slate-300">
            <span className="text-slate-400">Topology:</span>
            <span className="font-mono text-right">{model?.topology ?? 'Triangle'}</span>
            <span className="text-slate-400">Faces:</span>
            <span className="font-mono text-right">{model ? model.faces.toLocaleString() : '—'}</span>
            <span className="text-slate-400">Vertices:</span>
            <span className="font-mono text-right">{model ? model.vertices.toLocaleString() : '—'}</span>
            <span className="text-slate-400">Parts / Size:</span>
            <span className="font-mono text-right">
              {model ? `${model.part_count} · ${formatBytes(model.file_size_bytes)}` : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Empty State Prompt */}
      {!model && !isGenerating && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-2xl border border-[#252936] bg-[#13151c]/85 backdrop-blur px-6 py-5 text-center max-w-sm">
            <Box className="w-9 h-9 text-emerald-400 mx-auto mb-2.5" />
            <h3 className="text-sm font-semibold text-white">No Active 3D Asset</h3>
            <p className="mt-1 text-xs text-slate-400">
              Generate a high-poly 3D model from an image or prompt on the left, or upload/select a saved model on the right.
            </p>
          </div>
        </div>
      )}

      {/* Generation Overlay */}
      {isGenerating && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/65 backdrop-blur-sm">
          <div className="rounded-2xl border border-emerald-500/40 bg-[#13151c] px-6 py-5 text-center shadow-2xl max-w-sm w-full">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-semibold text-white">Generating Full-Quality 3D</span>
              <span className="text-base font-bold font-mono text-emerald-400">
                {generationProgress}%
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#0c0d11] border border-[#252936] overflow-hidden mb-3">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-500 ease-out"
                style={{ width: `${Math.max(4, Math.min(100, generationProgress))}%` }}
              />
            </div>
            <p className="text-xs font-medium text-emerald-300">{generationStage}</p>
            <p className="mt-2 text-[11px] text-slate-400">
              Auto-saving locally &amp; auto-downloading full .GLB at 100%
            </p>
          </div>
        </div>
      )}

      {/* Part Inspector Drawer (floating top-right inside viewport) */}
      {showPartInspector && model && (
        <div className="absolute top-4 right-4 z-10 w-60 max-h-[65%] flex flex-col rounded-xl border border-[#252936] bg-[#13151c]/95 backdrop-blur-md shadow-2xl">
          <div className="flex items-center justify-between px-3 py-2 border-b border-[#252936]">
            <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              Mesh Parts ({partNames.length || model.parts.length})
            </span>
            <button
              onClick={() => onSplitParts(model.id)}
              className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 transition"
              title="Run connected-component island splitting"
            >
              Split
            </button>
          </div>
          <div className="overflow-y-auto p-2 space-y-1">
            {(partNames.length > 0 ? partNames : model.parts.map((p) => p.name)).map((pName) => {
              const isHidden = hiddenParts.has(pName);
              const isSelected = selectedPart === pName;
              return (
                <div
                  key={pName}
                  className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-xs cursor-pointer transition ${
                    isSelected
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                      : 'hover:bg-[#1e222e] text-slate-300'
                  }`}
                  onClick={() => setSelectedPart((prev) => (prev === pName ? null : pName))}
                >
                  <span className="truncate pr-2">{pName}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePartVisible(pName);
                    }}
                    className="text-slate-400 hover:text-white shrink-0"
                  >
                    {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Floating Toolbar */}
      <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-center gap-2">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#252936] bg-[#13151c]/95 backdrop-blur-md px-3 py-2 shadow-2xl">
          {/* Shading modes */}
          <div className="flex items-center rounded-lg bg-[#0c0d11] p-0.5 border border-[#252936]">
            {(
              [
                ['pbr', 'PBR Textured'],
                ['clay', 'Clay / Matcap'],
                ['wireframe', 'Wireframe'],
              ] as [ShadingMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                onClick={() => setShading(mode)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                  shading === mode
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="h-5 w-px bg-[#252936] mx-0.5" />

          {/* Turntable & Part Inspector */}
          <button
            onClick={() => setAutoRotate((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
              autoRotate
                ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                : 'border-[#252936] bg-[#1a1d26] text-slate-300 hover:text-white'
            }`}
            title="Toggle turntable spin"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Turntable
          </button>

          <button
            onClick={() => setShowPartInspector((v) => !v)}
            disabled={!model}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition disabled:opacity-40 ${
              showPartInspector
                ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                : 'border-[#252936] bg-[#1a1d26] text-slate-300 hover:text-white'
            }`}
            title="Inspect or hide split mesh parts"
          >
            <Layers className="w-3.5 h-3.5" />
            Parts
          </button>

          {/* Local mesh tools */}
          {model && (
            <>
              <button
                onClick={() => onSplitParts(model.id)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#252936] bg-[#1a1d26] text-slate-300 hover:text-white transition"
                title="Split disconnected parts locally"
              >
                <Scissors className="w-3.5 h-3.5 text-cyan-400" />
                Split
              </button>

              {model.is_decimated ? (
                <button
                  onClick={() => onRestoreHigh(model.id)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition"
                  title="Restore original full high-poly GLB"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  High-Poly
                </button>
              ) : (
                <button
                  onClick={() => onDecimate(model.id)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#252936] bg-[#1a1d26] text-slate-300 hover:text-white transition"
                  title="Decimate to game-ready ~35k triangles"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                  Low-Poly
                </button>
              )}

              <button
                onClick={() => onNormalize(model.id)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#252936] bg-[#1a1d26] text-slate-300 hover:text-white transition"
                title="Center X/Z, ground feet Y=0, normalize height to 1.8m"
              >
                <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                1.8m Ground
              </button>
            </>
          )}

          <div className="h-5 w-px bg-[#252936] mx-0.5" />

          {/* Strict Export Buttons: ONLY .glb, .fbx, .obj */}
          <div className="flex items-center gap-1">
            {(['glb', 'fbx', 'obj'] as ExportFormat[]).map((fmt) => (
              <a
                key={fmt}
                href={model ? getExportUrl(model.id, fmt, 'active') : '#'}
                onClick={(e) => {
                  if (!model) e.preventDefault();
                }}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold uppercase transition ${
                  model
                    ? fmt === 'glb'
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                      : 'bg-[#1f2430] hover:bg-[#2a3142] text-slate-100 border border-[#32394a]'
                    : 'bg-[#1a1d26] text-slate-600 cursor-not-allowed'
                }`}
                title={`Export as .${fmt.toUpperCase()}`}
              >
                <Download className="w-3 h-3" />
                .{fmt}
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
