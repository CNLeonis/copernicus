"""Create slide-ready maps for the archived 250 m K-Means comparison.

Run from the repository root: python scripts/plot_k_comparison.py
The script checks the exported dataset and seed-42 metrics before saving figures.
"""

import csv
import hashlib
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.collections import PolyCollection
from sklearn.cluster import KMeans
from sklearn.metrics import calinski_harabasz_score, davies_bouldin_score, silhouette_score
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits


ROOT = Path(__file__).resolve().parents[1]
EXPERIMENTS = ROOT / "docs" / "experiments"
FIGURES = ROOT / "presentation"
GRID_M = 250
SEED = 42
K_GROUPS = ((2, 3, 4, 5), (6, 7, 8))
PALETTE = (
    "#193c61", "#158a91", "#d77c4b", "#8161a9",
    "#d0a637", "#bf5873", "#588452", "#777777",
)


def load_inputs():
    metadata = json.loads((EXPERIMENTS / "metadata.json").read_text(encoding="utf-8"))
    dataset_bytes = (EXPERIMENTS / "dataset.json").read_bytes()
    if hashlib.sha256(dataset_bytes).hexdigest() != metadata["dataset_sha256"]:
        raise ValueError("Exported dataset does not match experiment metadata")
    rows = [
        row for row in json.loads(dataset_bytes)
        if row["cell_size_m"] == GRID_M and row["analysis_status"] == "included"
    ]
    if len(rows) != metadata["grids"][str(GRID_M)]["sample_counts"]["n_samples"]:
        raise ValueError("Unexpected number of included cells")
    features = metadata["features"]
    matrix = np.asarray([[row[name] for name in features] for row in rows], dtype=float)
    if matrix.shape != (len(rows), 6) or not np.isfinite(matrix).all():
        raise ValueError("Expected six complete, finite count features")
    scaled = StandardScaler().fit_transform(np.log1p(matrix))
    runs = {
        int(record["k"]): record
        for record in csv.DictReader((EXPERIMENTS / "runs.csv").open(encoding="utf-8", newline=""))
        if int(record["size"]) == GRID_M and int(record["seed"]) == SEED
    }
    boundary = json.loads((EXPERIMENTS / "boundary.json").read_text(encoding="utf-8"))
    saved = {
        feature["properties"]["cell_id"]: feature["properties"]["cluster"]
        for feature in json.loads((EXPERIMENTS / "assignments.geojson").read_text(encoding="utf-8"))["features"]
        if feature["properties"]["size"] == GRID_M
    }
    return rows, scaled, runs, boundary, saved


def polygon_rings(geometry):
    polygons = geometry["coordinates"]
    if geometry["type"] == "Polygon":
        polygons = [polygons]
    elif geometry["type"] != "MultiPolygon":
        raise ValueError(f"Unsupported geometry: {geometry['type']}")
    return [np.asarray(polygon[0]) for polygon in polygons]


def verify_metric(actual, archived, name, k):
    if not np.isclose(actual, float(archived[name]), rtol=1e-8, atol=1e-6):
        raise ValueError(f"Recreated {name} differs from archived k={k} run")


def fit_runs(rows, scaled, archived_runs, saved):
    results = {}
    with threadpool_limits(limits=1):
        for k in range(2, 9):
            model = KMeans(
                n_clusters=k, init="k-means++", n_init=20, max_iter=300,
                random_state=SEED, algorithm="lloyd", tol=1e-4,
            ).fit(scaled)
            labels = model.labels_
            metrics = {
                "silhouette": silhouette_score(scaled, labels),
                "davies_bouldin": davies_bouldin_score(scaled, labels),
                "calinski_harabasz": calinski_harabasz_score(scaled, labels),
            }
            for name, value in metrics.items():
                verify_metric(value, archived_runs[k], name, k)
            if k == 2 and (
                set(saved) != {row["cell_id"] for row in rows}
                or any(saved[row["cell_id"]] != int(label) for row, label in zip(rows, labels, strict=True))
            ):
                raise ValueError("Recreated default labels differ from saved assignments")
            results[k] = (labels, metrics)
    return results


def draw_group(rows, boundary, results, ks, name):
    fig, axes = plt.subplots(1, len(ks), figsize=(16, 9), facecolor="white")
    fig.suptitle("Jak zmienia się podział Opola wraz z liczbą klastrów?", fontsize=18, y=0.98)
    fig.text(
        0.5, 0.935,
        "K-Means · siatka 250 m · 2534 komórki · 6 liczników usług · ziarno 42",
        ha="center", fontsize=11, color="#36475a",
    )
    boundaries = polygon_rings(boundary)
    all_points = np.concatenate(boundaries)
    min_x, min_y = all_points.min(axis=0)
    max_x, max_y = all_points.max(axis=0)
    padding_x = (max_x - min_x) * 0.025
    padding_y = (max_y - min_y) * 0.025

    for ax, k in zip(axes, ks, strict=True):
        labels, metrics = results[k]
        polygons, colors = [], []
        for row, label in zip(rows, labels, strict=True):
            for ring in polygon_rings(row["geometry"]):
                polygons.append(ring)
                colors.append(PALETTE[int(label)])
        ax.add_collection(PolyCollection(
            polygons, facecolors=colors, edgecolors="white", linewidths=0.055,
            rasterized=True,
        ))
        for ring in boundaries:
            ax.plot(ring[:, 0], ring[:, 1], color="#243548", linewidth=0.7)
        ax.set_xlim(min_x - padding_x, max_x + padding_x)
        ax.set_ylim(min_y - padding_y, max_y + padding_y)
        ax.set_aspect("equal")
        ax.axis("off")
        ax.set_title(f"k = {k}", fontsize=17, fontweight="bold", pad=9)
        caption = (
            f"Silhouette {metrics['silhouette']:.3f}  ·  "
            f"Davies–Bouldin {metrics['davies_bouldin']:.3f}\n"
            f"Calinski–Harabasz {metrics['calinski_harabasz']:.0f}  ·  "
            f"najmniejsza grupa {np.bincount(labels).min()}"
        ).replace(".", ",")
        ax.text(0.5, -0.035, caption, transform=ax.transAxes, ha="center", va="top", fontsize=10)

    fig.subplots_adjust(left=0.015, right=0.985, top=0.86, bottom=0.17, wspace=0.045)
    fig.text(
        0.5, 0.045,
        "Kolory i numery klastrów nie oznaczają tych samych grup między panelami. "
        "Metryki dotyczą przebiegu z ziarnem 42 i zgadzają się z runs.csv.",
        ha="center", fontsize=9, color="#526274",
    )
    for extension, options in (("png", {"dpi": 200}), ("svg", {})):
        fig.savefig(FIGURES / f"{name}.{extension}", facecolor="white", **options)
    plt.close(fig)


def main():
    FIGURES.mkdir(parents=True, exist_ok=True)
    rows, scaled, runs, boundary, saved = load_inputs()
    results = fit_runs(rows, scaled, runs, saved)
    for ks, name in zip(K_GROUPS, ("kmeans_k2_k5_250", "kmeans_k6_k8_250"), strict=True):
        draw_group(rows, boundary, results, ks, name)
        print(f"Saved {name}.png and {name}.svg")


if __name__ == "__main__":
    main()
