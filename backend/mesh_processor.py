"""Mesh analysis, connected-component part splitting, decimation, normalization, and strict export."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import trimesh

from fbx_exporter import export_glb_to_fbx

ALLOWED_EXPORT_FORMATS = {"glb", "fbx", "obj"}


def load_as_scene(file_path: Path) -> trimesh.Scene:
    loaded = trimesh.load(str(file_path), force="scene")
    if isinstance(loaded, trimesh.Scene):
        return loaded
    scene = trimesh.Scene()
    if isinstance(loaded, trimesh.Trimesh):
        scene.add_geometry(loaded, node_name="Mesh_01", geom_name="Mesh_01")
    return scene


def inspect_mesh_stats(file_path: Path) -> dict[str, Any]:
    """Return triangle faces, vertices, bounding box, and sub-mesh parts list."""
    scene = load_as_scene(file_path)
    total_faces = 0
    total_vertices = 0
    parts: list[dict[str, Any]] = []

    for idx, node_name in enumerate(scene.graph.nodes_geometry):
        _, geom_name = scene.graph[node_name]
        geom = scene.geometry.get(geom_name)
        if not isinstance(geom, trimesh.Trimesh):
            continue
        f_count = int(len(geom.faces))
        v_count = int(len(geom.vertices))
        total_faces += f_count
        total_vertices += v_count
        parts.append(
            {
                "id": f"part_{idx + 1}",
                "name": node_name or f"Part_{idx + 1}",
                "faces": f_count,
                "vertices": v_count,
            }
        )

    bounds = scene.bounds
    dimensions = [0.0, 0.0, 0.0]
    if bounds is not None and len(bounds) == 2:
        dims = bounds[1] - bounds[0]
        dimensions = [round(float(dims[0]), 4), round(float(dims[1]), 4), round(float(dims[2]), 4)]

    return {
        "topology": "Triangle",
        "faces": total_faces,
        "vertices": total_vertices,
        "part_count": len(parts),
        "parts": parts,
        "dimensions": dimensions,
    }


def ensure_glb(input_path: Path, output_glb: Path) -> Path:
    """Convert uploaded .glb/.fbx/.obj into a canonical .glb file."""
    ext = input_path.suffix.lower()
    if ext == ".glb":
        if input_path.resolve() != output_glb.resolve():
            output_glb.write_bytes(input_path.read_bytes())
        return output_glb

    scene = load_as_scene(input_path)
    if len(scene.geometry) == 0:
        raise ValueError(f"Could not parse valid 3D geometry from {input_path.name}")
    glb_bytes = scene.export(file_type="glb")
    output_glb.write_bytes(glb_bytes)
    return output_glb


def split_parts_glb(source_glb: Path, output_glb: Path) -> dict[str, Any]:
    """Split disconnected mesh islands via trimesh.graph.connected_components, with planar slicing fallback."""
    scene = load_as_scene(source_glb)
    all_islands: list[trimesh.Trimesh] = []

    for node_name in scene.graph.nodes_geometry:
        matrix, geom_name = scene.graph[node_name]
        geom = scene.geometry.get(geom_name)
        if not isinstance(geom, trimesh.Trimesh) or len(geom.faces) == 0:
            continue
        mesh = geom.copy()
        if matrix is not None:
            mesh.apply_transform(matrix)

        # Island splitting via trimesh.graph.connected_components
        islands = mesh.split(only_watertight=False)
        major_islands = [m for m in islands if len(m.faces) >= 12]
        if not major_islands:
            major_islands = list(islands) if len(islands) > 0 else [mesh]
        all_islands.extend(major_islands)

    split_meshes: list[tuple[str, trimesh.Trimesh]] = []
    if len(all_islands) > 1:
        all_islands.sort(key=lambda m: len(m.faces), reverse=True)
        for island in all_islands:
            split_meshes.append((f"Part_{len(split_meshes) + 1:02d}_Island", island))
    elif len(all_islands) == 1:
        # Single connected shell: slice along vertical Y mid-planes into upper/core/lower parts
        base_mesh = all_islands[0]
        bounds = base_mesh.bounds
        height = float(bounds[1][1] - bounds[0][1])
        if height > 1e-4 and len(base_mesh.faces) >= 40:
            y_low = float(bounds[0][1] + height * 0.36)
            y_high = float(bounds[0][1] + height * 0.72)
            centroids = base_mesh.triangles_center[:, 1]
            masks = [
                ("Head_Upper", centroids >= y_high),
                ("Torso_Core", (centroids >= y_low) & (centroids < y_high)),
                ("Lower_Base", centroids < y_low),
            ]
            for label, mask in masks:
                face_idx = np.nonzero(mask)[0]
                if len(face_idx) == 0:
                    continue
                sub = base_mesh.submesh([face_idx], append=True, repair=False)
                if isinstance(sub, trimesh.Trimesh) and len(sub.faces) > 0:
                    split_meshes.append((f"Part_{len(split_meshes) + 1:02d}_{label}", sub))
        else:
            split_meshes.append(("Part_01_Main", base_mesh))

    out_scene = trimesh.Scene()
    for part_name, part_mesh in split_meshes:
        out_scene.add_geometry(part_mesh, node_name=part_name, geom_name=part_name)

    output_glb.write_bytes(out_scene.export(file_type="glb"))
    return inspect_mesh_stats(output_glb)


def decimate_glb(source_glb: Path, output_glb: Path, target_faces: int = 35000) -> dict[str, Any]:
    """Reduce triangle count proportionally across sub-meshes to game-ready range (20k-50k)."""
    target_faces = max(2000, min(80000, int(target_faces)))
    scene = load_as_scene(source_glb)
    stats = inspect_mesh_stats(source_glb)
    current_faces = max(1, stats["faces"])

    if current_faces <= target_faces:
        if source_glb.resolve() != output_glb.resolve():
            output_glb.write_bytes(source_glb.read_bytes())
        return inspect_mesh_stats(output_glb)

    ratio = target_faces / float(current_faces)
    out_scene = trimesh.Scene()

    for idx, node_name in enumerate(scene.graph.nodes_geometry):
        matrix, geom_name = scene.graph[node_name]
        geom = scene.geometry.get(geom_name)
        if not isinstance(geom, trimesh.Trimesh) or len(geom.faces) == 0:
            continue
        mesh = geom.copy()
        if matrix is not None:
            mesh.apply_transform(matrix)

        part_target = max(100, int(round(len(mesh.faces) * ratio)))
        if len(mesh.faces) > part_target:
            try:
                mesh = mesh.simplify_quadric_decimation(face_count=part_target)
            except Exception:
                pass
        name = node_name or f"Part_{idx + 1}"
        out_scene.add_geometry(mesh, node_name=name, geom_name=name)

    output_glb.write_bytes(out_scene.export(file_type="glb"))
    return inspect_mesh_stats(output_glb)


def normalize_glb(source_glb: Path, output_glb: Path, target_height: float = 1.8) -> dict[str, Any]:
    """Scale uniformly to target_height meters, center X/Z at 0, and ground min Y to 0."""
    scene = load_as_scene(source_glb)
    bounds = scene.bounds
    if bounds is not None and len(bounds) == 2:
        extents = bounds[1] - bounds[0]
        height = float(extents[1])
        scale = (target_height / height) if height > 1e-5 else 1.0
        center_x = float((bounds[0][0] + bounds[1][0]) * 0.5)
        min_y = float(bounds[0][1])
        center_z = float((bounds[0][2] + bounds[1][2]) * 0.5)

        t_translate = trimesh.transformations.translation_matrix([-center_x, -min_y, -center_z])
        t_scale = trimesh.transformations.scale_matrix(scale)
        transform = t_scale @ t_translate
        scene.apply_transform(transform)

    output_glb.write_bytes(scene.export(file_type="glb"))
    return inspect_mesh_stats(output_glb)


def export_model_format(source_glb: Path, export_dir: Path, fmt: str) -> Path:
    """Strictly convert active model ONLY to .glb, .fbx, or .obj."""
    fmt_clean = fmt.lower().strip().lstrip(".")
    if fmt_clean not in ALLOWED_EXPORT_FORMATS:
        raise ValueError(
            f"Unsupported export format '{fmt}'. Only .glb, .fbx, and .obj are permitted."
        )

    export_dir.mkdir(parents=True, exist_ok=True)
    out_file = export_dir / f"export.{fmt_clean}"

    if fmt_clean == "glb":
        out_file.write_bytes(source_glb.read_bytes())
        return out_file

    if fmt_clean == "obj":
        scene = load_as_scene(source_glb)
        obj_data = scene.export(file_type="obj")
        if isinstance(obj_data, bytes):
            out_file.write_bytes(obj_data)
        else:
            out_file.write_text(str(obj_data), encoding="utf-8")
        return out_file

    # fmt_clean == "fbx"
    return export_glb_to_fbx(source_glb, out_file)
