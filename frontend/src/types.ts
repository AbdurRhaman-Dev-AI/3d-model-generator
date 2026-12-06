export type GenerationMode = 'image-to-3d' | 'text-to-3d';
export type ResolutionOption = 'Standard' | 'High';
export type TextureResOption = '2K' | '4K';
export type PoseOption = 'A-Pose' | 'T-Pose' | 'Custom';
export type ShadingMode = 'pbr' | 'clay' | 'wireframe';
export type ExportFormat = 'glb' | 'fbx' | 'obj';

export interface MeshPartInfo {
  id: string;
  name: string;
  faces: number;
  vertices: number;
}

export interface ModelMetadata {
  id: string;
  name: string;
  source: 'image-to-3d' | 'text-to-3d' | 'upload';
  prompt: string;
  settings: Record<string, unknown>;
  created_at: string;
  topology: string;
  faces: number;
  vertices: number;
  raw_faces?: number;
  raw_vertices?: number;
  part_count: number;
  parts: MeshPartInfo[];
  dimensions: [number, number, number];
  file_size_bytes: number;
  raw_file_size_bytes: number;
  has_thumbnail: boolean;
  is_decimated?: boolean;
}

export interface HealthStatus {
  status: string;
  colab_configured: boolean;
  colab_online: boolean;
  colab_url: string;
  gpu_info?: {
    gpu_name?: string;
    vram_gb?: number;
  };
  allowed_exports: string[];
}
