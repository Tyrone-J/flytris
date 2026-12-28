"""Construye el subconjunto del conectoma de FlyWire (v783) que corre en el navegador.

Fuentes (descargadas a data/raw/ si no están):
  - Completeness_783.csv, Connectivity_783.parquet  (Shiu et al. 2024, github.com/philshiu/Drosophila_brain_model)
  - Supplemental_file1_neuron_annotations.tsv       (Schlegel et al. 2024, github.com/flyconnectome/flywire_annotations)

Salida en public/connectome/:
  - brain.bin : 'FLY1' | u32 n | u32 nnz | i32 offsets[n+1] | i32 targets[nnz] | f32 weights[nnz]
                pesos = sinapsis con signo (Excitatory x Connectivity), CSR por neurona presináptica.
  - io.json   : grupos de neuronas por índice, retinas topográficas y metadatos.

Uso: python scripts/build_connectome.py [--max-neurons 50000] [--threshold 5]
"""
import argparse
import json
import struct
import sys
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "public" / "connectome"

# Commits fijos, no `main`: las anotaciones siguen cambiando. El 2026-09-29 se dividió la etiqueta "sugar/water"
# y el grupo de azúcar quedaba vacío. Además, otras etiquetas pueden dar otro subconjunto de neuronas, y los
# pesos entrenados con el anterior dejarían de servir sin dar ningún error.
SHIU = "https://raw.githubusercontent.com/philshiu/Drosophila_brain_model/91bdd1e7dcf193f3e7ca5a8933497fcef63b7960"
ANNOTATIONS = "https://raw.githubusercontent.com/flyconnectome/flywire_annotations/17fc57722002e1a7d38cdd0c89ac382bf92718da"
SOURCES = {
    "Completeness_783.csv": f"{SHIU}/Completeness_783.csv",
    "Connectivity_783.parquet": f"{SHIU}/Connectivity_783.parquet",
    "annotations.tsv": f"{ANNOTATIONS}/supplemental_files/Supplemental_file1_neuron_annotations.tsv",
}

GRID_ROWS, GRID_COLS = 20, 10


def download() -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    for name, url in SOURCES.items():
        dest = RAW / name
        if dest.exists():
            continue
        print(f"Descargando {name} ...")
        urllib.request.urlretrieve(url, dest)


def fail(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def retinotopic_grid(ann: pd.DataFrame, cell_type: str, side: str, per_cell: int, rng: np.random.Generator):
    """Proyecta las posiciones de las neuronas columnares de un ojo sobre sus 2 ejes principales
    y los reparte por cuantiles en una rejilla 20×10. Devuelve {(fila, col): [root_ids]}."""
    sub = ann[(ann.cell_type == cell_type) & (ann.side == side)].dropna(subset=["pos_x", "pos_y", "pos_z"])
    if len(sub) < GRID_ROWS * GRID_COLS * per_cell:
        fail(f"{cell_type} ({side}) tiene solo {len(sub)} neuronas, se necesitan {GRID_ROWS * GRID_COLS * per_cell}")
    xyz = sub[["pos_x", "pos_y", "pos_z"]].to_numpy(float, copy=True)
    xyz -= xyz.mean(0)
    _, _, vt = np.linalg.svd(xyz, full_matrices=False)
    pc = xyz @ vt[:2].T
    # El eje con más varianza va a las filas (el tablero es más alto que ancho).
    rows = np.minimum((pd.Series(pc[:, 0]).rank(pct=True).to_numpy() * GRID_ROWS).astype(int), GRID_ROWS - 1)
    cols = np.minimum((pd.Series(pc[:, 1]).rank(pct=True).to_numpy() * GRID_COLS).astype(int), GRID_COLS - 1)
    ids = sub.root_id.to_numpy()
    grid = {}
    for r in range(GRID_ROWS):
        for c in range(GRID_COLS):
            cand = ids[(rows == r) & (cols == c)]
            if len(cand) == 0:  # el cuantil 2D puede dejar huecos: usar la neurona más cercana al centro de la celda
                d = (rows - r) ** 2 + (cols - c) ** 2
                cand = ids[np.argsort(d)[: per_cell * 3]]
            grid[(r, c)] = list(rng.choice(cand, size=min(per_cell, len(cand)), replace=False))
    return grid


def bfs_depth(seeds: np.ndarray, src: np.ndarray, dst: np.ndarray, max_depth: int, n: int) -> np.ndarray:
    depth = np.full(n, 255, np.uint8)
    depth[seeds] = 0
    frontier = np.unique(seeds)
    for d in range(1, max_depth + 1):
        nxt = np.unique(dst[np.isin(src, frontier)])
        nxt = nxt[depth[nxt] == 255]
        depth[nxt] = d
        frontier = nxt
        print(f"    profundidad {d}: +{len(nxt)} neuronas")
        if len(nxt) == 0:
            break
    return depth


def write_csr(path: Path, n: int, pre: np.ndarray, post: np.ndarray, w: np.ndarray) -> None:
    order = np.lexsort((post, pre))
    pre, post, w = pre[order], post[order], w[order]
    offsets = np.zeros(n + 1, np.int32)
    np.cumsum(np.bincount(pre, minlength=n), out=offsets[1:])
    with open(path, "wb") as f:
        f.write(b"FLY1")
        f.write(struct.pack("<II", n, len(pre)))
        f.write(offsets.astype("<i4").tobytes())
        f.write(post.astype("<i4").tobytes())
        f.write(w.astype("<f4").tobytes())


def write_probe(con: pd.DataFrame, ann: pd.DataFrame, n_all: int) -> None:
    """Cerebro completo (sin recortar) para probar qué tipos celulares propagan la señal visual."""
    out = ROOT / "data" / "probe"
    out.mkdir(parents=True, exist_ok=True)
    write_csr(out / "brain.bin", n_all, con.Presynaptic_Index.to_numpy(), con.Postsynaptic_Index.to_numpy(),
              con["Excitatory x Connectivity"].to_numpy().astype(np.float32))
    a = ann.set_index("idx").reindex(range(n_all))
    meta = {
        "cellType": a.cell_type.fillna("").tolist(),
        "superClass": a.super_class.fillna("").tolist(),
        "side": a.side.fillna("").tolist(),
        "x": a.pos_x.fillna(0).round().astype(int).tolist(),
        "y": a.pos_y.fillna(0).round().astype(int).tolist(),
        "z": a.pos_z.fillna(0).round().astype(int).tolist(),
    }
    (out / "meta.json").write_text(json.dumps(meta))
    print(f"Escrito {out} ({n_all} neuronas, {len(con)} conexiones)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-neurons", type=int, default=50000)
    ap.add_argument("--threshold", type=int, default=5, help="sinapsis mínimas para expandir caminos")
    ap.add_argument("--per-cell", type=int, default=2, help="fotorreceptores por celda del tablero y por ojo")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--probe", action="store_true", help="exporta el cerebro completo a data/probe/ para scripts/probe-visual.ts")
    ap.add_argument("--out", type=str, default=None, help="carpeta de salida (por defecto public/connectome)")
    args = ap.parse_args()
    # En Windows, con la salida redirigida, la consola usa cp1252 y los "→" de los mensajes abortaban el script.
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    global OUT
    if args.out:
        OUT = Path(args.out)
    rng = np.random.default_rng(args.seed)

    download()
    comp = pd.read_csv(RAW / "Completeness_783.csv", index_col=0)
    con = pd.read_parquet(RAW / "Connectivity_783.parquet")
    ann = pd.read_csv(RAW / "annotations.tsv", sep="\t", low_memory=False)
    n_all = len(comp)
    id2idx = pd.Series(np.arange(n_all), index=comp.index)
    ann = ann[ann.root_id.isin(comp.index)].copy()
    coverage = len(ann) / n_all
    print(f"Conectoma completo: {n_all} neuronas, {len(con)} conexiones; anotaciones cubren {coverage:.1%}")
    if coverage < 0.9:
        fail("las anotaciones no coinciden con la versión 783 de los root_id")
    ann["idx"] = id2idx.loc[ann.root_id].to_numpy()

    if args.probe:
        write_probe(con, ann, n_all)
        return

    def by_type(pattern: str, col: str = "cell_type") -> np.ndarray:
        m = ann[ann[col].fillna("").str.fullmatch(pattern)]
        return m.idx.to_numpy()

    # ── Grupos de entrada / salida ──────────────────────────────────────────
    # La "pantalla" se proyecta en neuronas columnares de la médula y no en los fotorreceptores:
    # R1-8 y la lámina son histaminérgicos/graduados y en un modelo LIF no propagan spikes.
    # scripts/probe-visual.ts mostró que Tm20, Tm4 y Tm3 sí llegan a las neuronas descendentes.
    retinas = {}
    for ctype, key in [("Tm20", "board"), ("Tm4", "piece"), ("Tm3", "ghost")]:
        for side in ["left", "right"]:
            grid = retinotopic_grid(ann, ctype, side, args.per_cell, rng)
            retinas[f"{key}_{side}"] = {rc: id2idx.loc[ids].tolist() for rc, ids in grid.items()}

    groups = {
        "sugar": by_type("sugar/water", "cell_sub_class"),
        "bitter": by_type("bitter", "cell_sub_class"),
        "PAM": by_type(r"PAM\d\d"),
        "PPL1": by_type(r"PPL1\d\d"),  # dopamina de castigo
        "KC": by_type(r"KC.*"),
        "MBON": by_type(r"MBON.*"),
        "DN": ann[ann.super_class == "descending"].idx.to_numpy(),
        "VPN": ann[ann.super_class == "visual_projection"].idx.to_numpy(),
        "DNa01": by_type("DNa01"),
        "DNa02": by_type("DNa02"),
        "DNp01": by_type("DNp01"),
        "MDN": by_type("MDN"),
    }
    for k, v in groups.items():
        print(f"  grupo {k:7s}: {len(v)} neuronas")
        if len(v) == 0:
            fail(f"el grupo {k} está vacío: las anotaciones de data/raw/annotations.tsv no son las esperadas; "
                 "borra ese archivo y vuelve a ejecutar el script para descargar la versión fijada en SOURCES")

    retina_idx = np.unique([i for g in retinas.values() for ids in g.values() for i in ids])
    inputs = np.unique(np.concatenate([retina_idx, groups["sugar"], groups["bitter"]]))
    outputs = np.unique(np.concatenate([groups["DN"], groups["MBON"], groups["PAM"], groups["PPL1"], groups["KC"], groups["VPN"]]))
    required = np.unique(np.concatenate([inputs, outputs]))

    # ── Selección de caminos entrada → salida ───────────────────────────────
    strong = con[con.Connectivity >= args.threshold]
    src = strong.Presynaptic_Index.to_numpy()
    dst = strong.Postsynaptic_Index.to_numpy()
    print(f"BFS hacia delante desde {len(inputs)} entradas (conexiones >= {args.threshold} sinapsis)")
    fwd = bfs_depth(inputs, src, dst, 5, n_all)
    print(f"BFS hacia atrás desde {len(outputs)} salidas")
    bwd = bfs_depth(outputs, dst, src, 4, n_all)
    path_len = fwd.astype(int) + bwd.astype(int)
    on_path = np.where((fwd < 255) & (bwd < 255))[0]
    # Prioridad: caminos más cortos primero; a igual longitud, neuronas con más sinapsis fuertes.
    degree = np.bincount(src, minlength=n_all) + np.bincount(dst, minlength=n_all)
    order = on_path[np.lexsort((-degree[on_path], path_len[on_path]))]
    if args.max_neurons >= n_all:
        keep = np.arange(n_all)  # cerebro completo, sin recortar
    else:
        budget = args.max_neurons - len(required)
        if budget < 0:
            fail(f"los grupos obligatorios ({len(required)}) superan --max-neurons")
        extra = order[~np.isin(order, required)][:budget]
        keep = np.unique(np.concatenate([required, extra]))
    print(f"Subconjunto: {len(keep)} neuronas ({len(on_path)} en caminos entrada→salida)")

    # ── Reindexado y CSR ────────────────────────────────────────────────────
    remap = np.full(n_all, -1, np.int64)
    remap[keep] = np.arange(len(keep))
    pre = remap[con.Presynaptic_Index.to_numpy()]
    post = remap[con.Postsynaptic_Index.to_numpy()]
    mask = (pre >= 0) & (post >= 0)
    pre, post = pre[mask], post[mask]
    w = con["Excitatory x Connectivity"].to_numpy()[mask].astype(np.float32)
    order = np.lexsort((post, pre))
    pre, post, w = pre[order], post[order], w[order]
    n, nnz = len(keep), len(pre)
    offsets = np.zeros(n + 1, np.int32)
    np.cumsum(np.bincount(pre, minlength=n), out=offsets[1:])

    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "brain.bin", "wb") as f:
        f.write(b"FLY1")
        f.write(struct.pack("<II", n, nnz))
        f.write(offsets.astype("<i4").tobytes())
        f.write(post.astype("<i4").tobytes())
        f.write(w.astype("<f4").tobytes())

    def rm(a):
        return sorted(int(x) for x in remap[np.asarray(a, dtype=int)] if x >= 0)

    io = {
        "n": n,
        "nnz": nnz,
        "source": "FlyWire FAFB v783 (Dorkenwald et al. 2024; Schlegel et al. 2024) via Shiu et al. 2024",
        "grid": [GRID_ROWS, GRID_COLS],
        "groups": {k: rm(v) for k, v in groups.items()},
        "retinas": {
            name: [[rm(g[(r, c)]) for c in range(GRID_COLS)] for r in range(GRID_ROWS)]
            for name, g in retinas.items()
        },
        "rootIds": [str(x) for x in comp.index.to_numpy()[keep]],
        "cellTypes": ann.set_index("idx").cell_type.reindex(keep).fillna("").tolist(),
    }
    # Campos receptivos de 1 salto: para cada neurona del subconjunto que no es de entrada, de qué celdas
    # del tablero recibe sinapsis directas (a través de las neuronas visuales de entrada). Si sus entradas
    # se concentran en un vecindario de 3×3 celdas, se le asigna esa celda: la lectura convolucional puede
    # así ver la actividad procesada del lóbulo óptico como un mapa retinotópico, no solo la retina.
    cell_of = {}
    for grid in retinas.values():
        for (r, c), ids in grid.items():
            for i in ids:
                cell_of[int(i)] = (r, c)
    pre_all = con.Presynaptic_Index.to_numpy()
    post_all = con.Postsynaptic_Index.to_numpy()
    w_syn = con.Connectivity.to_numpy()
    in_set = np.fromiter(cell_of.keys(), dtype=np.int64)
    m = np.isin(pre_all, in_set) & (remap[post_all] >= 0) & ~np.isin(post_all, in_set)
    rf_idx, rf_row, rf_col = [], [], []
    df = pd.DataFrame({"post": post_all[m], "pre": pre_all[m], "w": w_syn[m]})
    df["r"] = [cell_of[int(x)][0] for x in df.pre]
    df["c"] = [cell_of[int(x)][1] for x in df.pre]
    for post, g in df.groupby("post"):
        tot = g.w.sum()
        if tot < 3:
            continue
        r0 = (g.r * g.w).sum() / tot
        c0 = (g.c * g.w).sum() / tot
        near = g.w[(abs(g.r - r0) <= 1.5) & (abs(g.c - c0) <= 1.5)].sum()
        if near / tot >= 0.6:
            rf_idx.append(int(remap[post])); rf_row.append(int(round(r0))); rf_col.append(int(round(c0)))
    io["rf"] = {"idx": rf_idx, "row": rf_row, "col": rf_col}
    print(f"Campos receptivos retinotópicos (1 salto): {len(rf_idx)} neuronas")

    (OUT / "io.json").write_text(json.dumps(io))

    # Posiciones 3D (µm) y grupo de cada neurona, para dibujar el cerebro en vivo.
    # FlyWire da coordenadas en vóxeles de 4×4×40 nm; y crece hacia abajo en las imágenes.
    a = ann.set_index("idx").reindex(keep)
    xyz = np.stack([a.pos_x.to_numpy(float) * 4, -a.pos_y.to_numpy(float) * 4, a.pos_z.to_numpy(float) * 40], 1) / 1000
    xyz = np.where(np.isnan(xyz), np.nanmean(xyz, 0), xyz)
    xyz -= xyz.mean(0)
    group = np.zeros(n, np.uint8)
    for gi, (name, idxs) in enumerate([("visual", retina_idx), ("KC", groups["KC"]), ("MBON", groups["MBON"]),
                                       ("PAM", groups["PAM"]), ("DN", groups["DN"]), ("sugar", groups["sugar"]),
                                       ("bitter", groups["bitter"]), ("PPL1", groups["PPL1"])], start=1):
        group[remap[idxs]] = gi
    with open(OUT / "neurons.bin", "wb") as f:
        f.write(b"FLYP")
        f.write(struct.pack("<I", n))
        f.write(xyz.astype("<f4").tobytes())
        f.write(group.tobytes())

    n_plastic = int(np.sum(np.isin(pre, rm(groups["KC"])) & np.isin(post, rm(groups["MBON"])) & (w > 0)))
    size_mb = (OUT / "brain.bin").stat().st_size / 1e6
    print(f"Escrito brain.bin ({n} neuronas, {nnz} conexiones, {size_mb:.1f} MB), {n_plastic} sinapsis KC→MBON plásticas")
    for k, v in io["groups"].items():
        print(f"  {k:7s}: {len(v)}")


if __name__ == "__main__":
    main()
