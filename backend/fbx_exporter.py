"""Pure-Python FBX 7.4.0 ASCII exporter for trimesh scenes and meshes.

Produces multi-mesh FBX files with normals and UVs compatible with Blender,
Unity, Unreal Engine, Mixamo, and Three.js FBXLoader without requiring
external proprietary SDKs on Windows.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Iterable, Tuple

import numpy as np
import trimesh


def _format_flat_floats(arr: np.ndarray, decimals: int = 6) -> str:
    flat = np.asarray(arr, dtype=np.float64).ravel()
    return ",".join(f"{v:.{decimals}f}" for v in flat)


def _format_fbx_poly_indices(faces: np.ndarray) -> str:
    """FBX encodes the last vertex index of each polygon as bitwise ~idx (-idx - 1)."""
    out: list[str] = []
    for f in np.asarray(faces, dtype=np.int64):
        out.append(str(int(f[0])))
        out.append(str(int(f[1])))
        out.append(str(-int(f[2]) - 1))
    return ",".join(out)


def _iter_scene_meshes(source_path: Path) -> list[Tuple[str, trimesh.Trimesh]]:
    loaded = trimesh.load(str(source_path), force="scene")
    meshes: list[Tuple[str, trimesh.Trimesh]] = []
    if isinstance(loaded, trimesh.Scene):
        for idx, (node_name, geom_name) in enumerate(
            [(n, loaded.graph[n][1]) for n in loaded.graph.nodes_geometry]
        ):
            geom = loaded.geometry.get(geom_name)
            if isinstance(geom, trimesh.Trimesh) and len(geom.faces) > 0:
                m = geom.copy()
                matrix, _ = loaded.graph.get(node_name)
                if matrix is not None:
                    m.apply_transform(matrix)
                safe_name = "".join(ch if ch.isalnum() or ch in "_-" else "_" for ch in node_name)
                meshes.append((safe_name or f"Part_{idx + 1}", m))
    elif isinstance(loaded, trimesh.Trimesh) and len(loaded.faces) > 0:
        meshes.append(("Mesh_01", loaded))
    return meshes


def export_glb_to_fbx(source_glb: Path, output_fbx: Path) -> Path:
    """Convert a .glb/.obj scene into .fbx (uses assimp CLI if present, else pure Python FBX 7.4 ASCII)."""
    assimp_bin = shutil.which("assimp")
    if assimp_bin:
        proc = subprocess.run(
            [assimp_bin, "export", str(source_glb), str(output_fbx), "-ffbx"],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0 and output_fbx.exists() and output_fbx.stat().st_size > 0:
            return output_fbx

    meshes = _iter_scene_meshes(source_glb)
    if not meshes:
        raise ValueError("No valid triangle meshes found to export as FBX.")

    lines: list[str] = [
        "; FBX 7.4.0 project file",
        "; Created by Self-Hosted 3D Asset Studio",
        "FBXHeaderExtension:  {",
        "    FBXHeaderVersion: 1003",
        "    FBXVersion: 7400",
        "    Creator: \"Self-Hosted 3D Asset Studio\"",
        "}",
        "GlobalSettings:  {",
        "    Version: 1000",
        "    Properties70:  {",
        "        P: \"UpAxis\", \"int\", \"Integer\", \"\",1",
        "        P: \"UpAxisSign\", \"int\", \"Integer\", \"\",1",
        "        P: \"FrontAxis\", \"int\", \"Integer\", \"\",2",
        "        P: \"FrontAxisSign\", \"int\", \"Integer\", \"\",1",
        "        P: \"CoordAxis\", \"int\", \"Integer\", \"\",0",
        "        P: \"CoordAxisSign\", \"int\", \"Integer\", \"\",1",
        "        P: \"UnitScaleFactor\", \"double\", \"Number\", \"\",100",
        "    }",
        "}",
        "Definitions:  {",
        "    Version: 100",
        f"    Count: {len(meshes) * 3 + 1}",
        "    ObjectType: \"GlobalSettings\" { Count: 1 }",
        f"    ObjectType: \"Geometry\" {{ Count: {len(meshes)} }}",
        f"    ObjectType: \"Model\" {{ Count: {len(meshes)} }}",
        f"    ObjectType: \"Material\" {{ Count: {len(meshes)} }}",
        "}",
        "Objects:  {",
    ]

    connections: list[str] = []
    next_id = 100000

    for name, mesh in meshes:
        geom_id = next_id
        model_id = next_id + 1
        mat_id = next_id + 2
        next_id += 10

        # Scale meters -> cm for standard FBX unit convention
        verts = np.asarray(mesh.vertices, dtype=np.float64) * 100.0
        faces = np.asarray(mesh.faces, dtype=np.int64)
        normals = np.asarray(mesh.vertex_normals, dtype=np.float64)

        has_uv = (
            hasattr(mesh.visual, "uv")
            and mesh.visual.uv is not None
            and len(mesh.visual.uv) == len(verts)
        )
        uvs = np.asarray(mesh.visual.uv, dtype=np.float64) if has_uv else None

        lines.extend(
            [
                f"    Geometry: {geom_id}, \"Geometry::{name}\", \"Mesh\" {{",
                f"        Vertices: *{verts.size} {{",
                f"            a: {_format_flat_floats(verts, 5)}",
                "        }",
                f"        PolygonVertexIndex: *{faces.size} {{",
                f"            a: {_format_fbx_poly_indices(faces)}",
                "        }",
                "        GeometryVersion: 124",
                "        LayerElementNormal: 0 {",
                "            Version: 101",
                "            Name: \"\"",
                "            MappingInformationType: \"ByVertice\"",
                "            ReferenceInformationType: \"Direct\"",
                f"            Normals: *{normals.size} {{",
                f"                a: {_format_flat_floats(normals, 5)}",
                "            }",
                "        }",
            ]
        )

        if uvs is not None:
            lines.extend(
                [
                    "        LayerElementUV: 0 {",
                    "            Version: 101",
                    "            Name: \"UVMap\"",
                    "            MappingInformationType: \"ByVertice\"",
                    "            ReferenceInformationType: \"Direct\"",
                    f"            UV: *{uvs.size} {{",
                    f"                a: {_format_flat_floats(uvs, 5)}",
                    "            }",
                    "        }",
                ]
            )

        lines.extend(
            [
                "        Layer: 0 {",
                "            Version: 100",
                "            LayerElement:  {",
                "                Type: \"LayerElementNormal\"",
                "                TypedIndex: 0",
                "            }",
                *(
                    [
                        "            LayerElement:  {",
                        "                Type: \"LayerElementUV\"",
                        "                TypedIndex: 0",
                        "            }",
                    ]
                    if uvs is not None
                    else []
                ),
                "        }",
                "    }",
                f"    Model: {model_id}, \"Model::{name}\", \"Mesh\" {{",
                "        Version: 232",
                "        Properties70:  {",
                "            P: \"ScalingMax\", \"Vector3D\", \"Vector\", \"\",0,0,0",
                "            P: \"DefaultAttributeIndex\", \"int\", \"Integer\", \"\",0",
                "        }",
                "        Shading: T",
                "        Culling: \"CullingOff\"",
                "    }",
                f"    Material: {mat_id}, \"Material::{name}_Mat\", \"\" {{",
                "        Version: 102",
                "        ShadingModel: \"phong\"",
                "        Properties70:  {",
                "            P: \"DiffuseColor\", \"Color\", \"\", \"A\",0.78,0.80,0.84",
                "            P: \"SpecularColor\", \"Color\", \"\", \"A\",0.25,0.25,0.25",
                "            P: \"ShininessExponent\", \"Number\", \"\", \"A\",24",
                "        }",
                "    }",
            ]
        )

        connections.append(f"    C: \"OO\",{model_id},0")
        connections.append(f"    C: \"OO\",{geom_id},{model_id}")
        connections.append(f"    C: \"OO\",{mat_id},{model_id}")

    lines.append("}")
    lines.append("Connections:  {")
    lines.extend(connections)
    lines.append("}")

    output_fbx.write_text("\n".join(lines), encoding="utf-8")
    return output_fbx
