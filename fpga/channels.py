"""Fit low-band insertion loss and score unseen frequencies on each measured path."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
MEASUREMENTS = HERE.parent / "validation" / "measurements"
SOURCES = json.loads((MEASUREMENTS / "results.json").read_bytes())


def original(folder, key):
    source = SOURCES[key]
    archive = folder / source["archive"]
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != source["sha256"]:
            raise ValueError(f"Unexpected archive digest for {archive.name}")
    return ZipFile(archive)


def loss_path(data):
    binary = subprocess.check_output(["node", MEASUREMENTS / "convert.mjs"], input=data)
    values = {}
    for row in struct.iter_unpack("<33d", binary):
        hz = round(row[0])
        # Sdd21 is row 1, column 0 of the row-major 4 by 4 complex matrix.
        if hz in values or abs(row[0] - hz) > 0.001:
            raise ValueError("Duplicate or off-grid frequency")
        values[hz] = -20 * math.log10(math.hypot(row[9], row[10]))
    return values


def compare(values):
    # Identical 10 MHz grid, 1000 points per interval on both fixtures.
    fit = [(i/100, values[i*10_000_000]) for i in range(1, 1001)]
    test = [(i/100, values[i*10_000_000]) for i in range(1001, 2001)]
    xx = math.fsum(f for f, _ in fit)
    xy = math.fsum(f*math.sqrt(f) for f, _ in fit)
    yy = math.fsum(f*f for f, _ in fit)
    xz = math.fsum(math.sqrt(f)*d for f, d in fit)
    yz = math.fsum(f*d for f, d in fit)
    det = xx*yy - xy*xy
    a, b = (xz*yy - yz*xy)/det, (yz*xx - xz*xy)/det

    def metrics(skin, dielectric):
        delta = [skin*math.sqrt(f) + dielectric*f - d for f, d in test]
        worst = max(range(len(delta)), key=lambda i: abs(delta[i]))
        return dict(rmseDb=round(math.sqrt(math.fsum(v*v for v in delta)/len(delta)), 6),
                    biasDb=round(math.fsum(delta)/len(delta), 6),
                    peakAbsDb=round(abs(delta[worst]), 6), peakGHz=test[worst][0])

    return dict(a=round(a, 9), b=round(b, 9), linearSlope=round(yz/yy, 9),
                linear=metrics(0, yz/yy), twoTerm=metrics(a, b),
                measured20GHzDb=round(test[-1][1], 6),
                predicted20GHzDb=round(a*math.sqrt(20)+20*b, 6))


def evaluate(folder):
    rows = []
    for key in ("board", "cable"):
        source = SOURCES[key]
        with original(folder, key) as z:
            for entry in source["paths"]:
                values = loss_path(z.read(entry["file"]))
                for freq, loss in zip(source["bandsGHz"], entry["lossDb"], strict=True):
                    if abs(values[round(freq*1e9)] - loss) > 0.000001:
                        raise ValueError(f"Port or loss mismatch at {freq} GHz")
                rows.append(dict(file=entry["file"], **compare(values)))
    return dict(trainGHz=[0.01, 10], testGHz=[10.01, 20], stepMHz=10, paths=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archives", type=Path)
    parser.add_argument("--export", type=Path, help="write a new JSON report instead of comparing")
    args = parser.parse_args()
    report = evaluate(args.archives)
    if args.export:
        with args.export.open("x", encoding="utf8", newline="\n") as file:
            print(json.dumps(report, indent=2), file=file)
    elif report != json.loads((HERE / "channels.json").read_bytes()):
        raise SystemExit("Recomputed loss results differ from channels.json")
    for row in report["paths"]:
        print(row["file"], row["linear"]["rmseDb"], row["twoTerm"]["rmseDb"])
