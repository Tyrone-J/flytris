"""Descarga el modelo 3D de la mosca de flybody (TuragaLab, Apache-2.0) a public/fly/.

Uso: python scripts/fetch_fly_assets.py
"""
import json
import re
import urllib.request
from pathlib import Path

# Commit fijo para que todos descarguen el mismo modelo.
REPO = "https://raw.githubusercontent.com/TuragaLab/flybody/d015e9bfe441bd90ae431bac24c55cb74bdbce26/flybody/fruitfly/assets"
OUT = Path(__file__).resolve().parent.parent / "public" / "fly"


def fetch(name: str) -> bytes:
    with urllib.request.urlopen(f"{REPO}/{name}") as r:
        return r.read()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    xml = fetch("fruitfly.xml")
    (OUT / "fruitfly.xml").write_bytes(xml)
    files = sorted(set(re.findall(r'file="([^"]+\.obj)"', xml.decode())))
    print(f"fruitfly.xml referencia {len(files)} mallas .obj")
    for i, f in enumerate(files, 1):
        dest = OUT / f
        if not dest.exists():
            dest.write_bytes(fetch(f))
        print(f"  [{i}/{len(files)}] {f}")
    (OUT / "LICENSE-flybody.txt").write_text(
        "Modelo de mosca de flybody (https://github.com/TuragaLab/flybody), licencia Apache-2.0.\n"
    )
    (OUT / "manifest.json").write_text(json.dumps(files, indent=1))
    print("Listo:", OUT)


if __name__ == "__main__":
    main()
