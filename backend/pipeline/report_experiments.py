"""Reproducible report experiments; database access is strictly read-only.

python -m pipeline.report_experiments --output /deliverables/experiments \
    --snapshot /snapshot/opole.dump --commit <git SHA>
"""
import argparse
import csv
import hashlib
import itertools
import json
import platform
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import sklearn
from sklearn.cluster import KMeans
from sklearn.metrics import adjusted_rand_score
from sklearn.model_selection import GroupShuffleSplit
from sklearn.preprocessing import RobustScaler, StandardScaler
from sqlalchemy import text
from threadpoolctl import threadpool_limits

from app.core.config import FEATURE_COLUMNS
from app.database import get_engine
from pipeline.ml import COUNT_COLUMNS, cluster_metrics, cluster_statistics, feature_matrix, select_complete_rows

SEEDS = (42, 43, 44, 45, 46)
KS = tuple(range(2, 9))


def fit_model(matrix, k, seed):
    return KMeans(n_clusters=k, init="k-means++", n_init=20, max_iter=300,
                  random_state=seed, algorithm="lloyd", tol=1e-4).fit(matrix)


def choose_k(results):
    valid = [r for r in results if r["silhouette"] is not None]
    if not valid:
        raise ValueError("No valid silhouette scores")
    return max(valid, key=lambda r: (r["silhouette"], -r["k"]))["k"]


def spatial_split(matrix, groups, seed):
    train, test = next(GroupShuffleSplit(n_splits=1, test_size=.30,
                                        random_state=seed).split(matrix, groups=groups))
    if set(np.asarray(groups)[train]) & set(np.asarray(groups)[test]):
        raise AssertionError("Spatial groups leaked between partitions")
    return train, test


def write_csv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def analyze(output, snapshot, commit):
    output.mkdir(parents=True, exist_ok=True)
    engine = get_engine()
    # A consistent, read-only snapshot protects the application's saved runs.
    with engine.connect().execution_options(isolation_level="REPEATABLE READ") as conn:
        conn.execute(text("SET TRANSACTION READ ONLY"))
        db_version = conn.execute(text("SELECT version(), postgis_full_version()")).one()
        cols = ", ".join("f." + c for c in FEATURE_COLUMNS)
        rows = [dict(r) for r in conn.execute(text(
            "SELECT c.id AS cell_id, c.cell_size_m, c.area_m2, c.analysis_status, c.land_use_status, "
            "ST_X(c.representative_point) AS x, ST_Y(c.representative_point) AS y, "
            "ST_AsGeoJSON(c.geometry)::json AS geometry, a.accessibility_class, " + cols +
            " FROM analysis_cells c LEFT JOIN cell_features f ON f.cell_id=c.id "
            "LEFT JOIN accessibility_results a ON a.cell_id=c.id ORDER BY c.cell_size_m,c.id"
        )).mappings()]
        services = [dict(r) for r in conn.execute(text(
            "SELECT category, inside_city, count(*) AS n FROM services "
            "GROUP BY category,inside_city ORDER BY category,inside_city"
        )).mappings()]
        published = [dict(r) for r in conn.execute(text(
            "SELECT * FROM ml_runs WHERE algorithm='kmeans' AND is_published ORDER BY id"
        )).mappings()]
        saved_labels = [dict(r) for r in conn.execute(text(
            "SELECT a.* FROM cluster_assignments a JOIN ml_runs r ON r.id=a.run_id "
            "WHERE r.algorithm='kmeans' AND r.is_published"
        )).mappings()]
        boundary = conn.execute(text("SELECT ST_AsGeoJSON(geometry)::json FROM city_boundary WHERE id=1")).scalar_one()
    metadata = {
        "created_at_utc": datetime.now(timezone.utc).isoformat(), "commit": commit,
        "snapshot_sha256": hashlib.sha256(snapshot.read_bytes()).hexdigest(),
        "python": platform.python_version(), "numpy": np.__version__, "sklearn": sklearn.__version__,
        "database": list(db_version), "features": list(COUNT_COLUMNS), "seeds": SEEDS,
        "k_values": KS, "parameters": {"init": "k-means++", "n_init": 20, "max_iter": 300,
        "algorithm": "lloyd", "tol": 1e-4}, "services": services,
        "published_runs": published, "grids": {},
    }
    (output / "dataset.json").write_text(json.dumps(rows, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    metadata["dataset_sha256"] = hashlib.sha256((output / "dataset.json").read_bytes()).hexdigest()
    (output / "boundary.json").write_text(json.dumps(boundary), encoding="utf-8")
    all_runs, all_summaries, spatial_results, spatial_candidates = [], [], [], []
    assignment_features = []
    for size, scaler_type in ((250, StandardScaler), (500, RobustScaler)):
        grid_rows = [r for r in rows if r["cell_size_m"] == size]
        selected, counts = select_complete_rows(grid_rows, "all", COUNT_COLUMNS)
        nine, counts9 = select_complete_rows(grid_rows, "all", FEATURE_COLUMNS)
        matrix = feature_matrix(selected, COUNT_COLUMNS)
        scaler = scaler_type().fit(matrix)
        scaled = scaler.transform(matrix)
        labels_by_k, runs, summaries = {}, [], []
        for k in KS:
            labels_by_k[k] = []
            for seed in SEEDS:
                model = fit_model(scaled, k, seed)
                metrics = cluster_metrics(scaled, model.labels_)
                labels_by_k[k].append(model.labels_)
                runs.append({"size": size, "scaler": scaler_type.__name__, "k": k, "seed": seed,
                             "n": len(selected), **metrics, "inertia": float(model.inertia_),
                             "smallest_cluster": int(np.bincount(model.labels_).min())})
            same_k = [r for r in runs if r["k"] == k]
            agreements = [adjusted_rand_score(a, b) for a, b in itertools.combinations(labels_by_k[k], 2)]
            summary = {"size": size, "k": k}
            for metric in ("silhouette", "davies_bouldin", "calinski_harabasz", "inertia"):
                values = [r[metric] for r in same_k]
                summary.update({metric: float(np.mean(values)), metric + "_min": float(min(values)),
                                metric + "_max": float(max(values))})
            summary.update(ari_mean=float(np.mean(agreements)), ari_min=float(min(agreements)),
                           smallest_cluster=min(r["smallest_cluster"] for r in same_k))
            summaries.append(summary)
        best_k = choose_k(summaries)
        base_labels = labels_by_k[2][0]
        repeated = fit_model(scaled, 2, 42).labels_
        if not np.array_equal(base_labels, repeated):
            raise AssertionError("Fixed-seed repeatability failed")
        groups = np.array([f"{int(r['x']//1000)}:{int(r['y']//1000)}" for r in selected])
        for seed in (42, 43, 44):
            train, test = spatial_split(matrix, groups, seed)
            split_scaler = scaler_type().fit(matrix[train])
            x_train, x_test = split_scaler.transform(matrix[train]), split_scaler.transform(matrix[test])
            candidates, models = [], {}
            for k in KS:
                model = fit_model(x_train, k, 42)
                models[k] = model
                candidates.append({"size": size, "split_seed": seed, "k": k,
                                   **cluster_metrics(x_train, model.labels_)})
            chosen = choose_k(candidates)
            model = models[chosen]
            predicted = model.predict(x_test)
            spatial_results.append({"size": size, "split_seed": seed, "selected_k": chosen,
                                    "train_n": len(train), "test_n": len(test),
                                    "train_groups": len(set(groups[train])), "test_groups": len(set(groups[test])),
                                    "train_silhouette": next(r["silhouette"] for r in candidates if r["k"] == chosen),
                                    "test_silhouette": cluster_metrics(x_test, predicted)["silhouette"],
                                    "ari_to_full_same_k": float(adjusted_rand_score(labels_by_k[chosen][0][train], model.labels_))})
            spatial_candidates.extend(candidates)
        profiles = cluster_statistics(selected, base_labels)
        for profile in profiles:
            members = [r for r, label in zip(selected, base_labels) if label == profile["cluster_label"]]
            profile["assessment_counts"] = dict(Counter(r["accessibility_class"] for r in members))
            profile["low_potentially_residential"] = sum(r["accessibility_class"] == "low" and r["land_use_status"] == "potentially_residential" for r in members)
        agreement = []
        for run in published:
            if run["cell_size_m"] != size or run["parameters"].get("feature_set") != "counts_six":
                continue
            saved = {r["cell_id"]: r["cluster_label"] for r in saved_labels if r["run_id"] == run["id"]}
            if set(saved) != {r["cell_id"] for r in selected}:
                raise AssertionError("Saved model uses a different set of cells")
            agreement.append({"run_id": run["id"], "ari": float(adjusted_rand_score(base_labels, [saved[r["cell_id"]] for r in selected]))})
        metadata["grids"][str(size)] = {"sample_counts": counts, "all_nine_sample_counts": counts9,
            "scaler": scaler_type.__name__, "best_k": best_k, "profiles_k2_seed42": profiles,
            "published_agreement": agreement, "repeatability_passed": True,
            "correlation_log_counts": np.corrcoef(matrix.T).tolist(),
            "scaler_center": (scaler.mean_ if size == 250 else scaler.center_).tolist(),
            "scaler_scale": scaler.scale_.tolist()}
        for row, label in zip(selected, base_labels):
            assignment_features.append({"type": "Feature", "geometry": row["geometry"], "properties": {
                "cell_id": row["cell_id"], "size": size, "cluster": int(label),
                "assessment": row["accessibility_class"], "land_use_status": row["land_use_status"]}})
        all_runs.extend(runs)
        all_summaries.extend(summaries)
        print(f"{size} m: n={len(selected)}, best k={best_k}, published agreement={agreement}", flush=True)
    for name, values in (("runs", all_runs), ("summary", all_summaries),
                         ("spatial", spatial_results), ("spatial_candidates", spatial_candidates)):
        write_csv(output / (name + ".csv"), values)
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    (output / "assignments.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": assignment_features}), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    with threadpool_limits(limits=1):
        analyze(args.output, args.snapshot, args.commit)
