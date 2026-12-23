#!/usr/bin/env python3
"""Independent RLGC recomputation and ngspice finite-ladder comparison."""

import argparse
import cmath
import json
import math
import pathlib
import re
import subprocess
import tempfile


def complex_pair(value):
    return [value.real, value.imag]


def multiply(left, right):
    a, b, c, d = left
    e, f, g, h = right
    return (a * e + b * g, a * f + b * h, c * e + d * g, c * f + d * h)


def line_abcd(section, frequency_hz):
    omega = 2 * math.pi * frequency_hz
    resistance = section["rOhmPerM"] + section["skinOhmPerMPerSqrtHz"] * math.sqrt(frequency_hz)
    conductance = section["gSPerM"] + omega * section["cFPerM"] * section["lossTangent"]
    series = complex(resistance, omega * section["lHPerM"])
    shunt = complex(conductance, omega * section["cFPerM"])
    gamma = cmath.sqrt(series * shunt)
    argument = gamma * section["lengthM"]
    ratio = 1 + argument * argument / 6 + argument ** 4 / 120 if abs(argument) < 1e-7 else cmath.sinh(argument) / argument
    diagonal = cmath.cosh(argument)
    return (diagonal, series * ratio * section["lengthM"], shunt * ratio * section["lengthM"], diagonal)


def abcd_to_s(matrix, reference_ohm):
    a, b, c, d = matrix
    denominator = a + b / reference_ohm + c * reference_ohm + d
    determinant = a * d - b * c
    return ((a + b / reference_ohm - c * reference_ohm - d) / denominator,
            2 / denominator,
            2 * determinant / denominator,
            (-a + b / reference_ohm - c * reference_ohm + d) / denominator)


def independent_s(model, frequencies_hz):
    rows = []
    for frequency_hz in frequencies_hz:
        matrix = (1 + 0j, 0j, 0j, 1 + 0j)
        for element in model["elements"]:
            if element["kind"] != "line":
                raise ValueError("independent reference supports line elements only")
            matrix = multiply(matrix, line_abcd(element, frequency_hz))
        rows.append([complex_pair(value) for value in abcd_to_s(matrix, model["referenceOhm"])])
    return rows


def maximum_error(left, right):
    largest = 0.0
    for left_row, right_row in zip(left, right):
        for left_value, right_value in zip(left_row, right_row):
            difference = complex(left_value[0], left_value[1]) - complex(right_value[0], right_value[1])
            largest = max(largest, abs(difference))
    return largest


def ngspice_netlist(section, frequencies_hz, cells):
    if section["skinOhmPerMPerSqrtHz"] != 0 or section["lossTangent"] != 0:
        raise ValueError("ngspice ladder requires frequency-independent RLGC")
    length_per_cell = section["lengthM"] / cells
    half_resistance = section["rOhmPerM"] * length_per_cell / 2
    half_inductance = section["lHPerM"] * length_per_cell / 2
    capacitance = section["cFPerM"] * length_per_cell
    conductance = section["gSPerM"] * length_per_cell
    lines = ["LaneScope RLGC finite-ladder validation", "Vsrc source 0 AC 2", "Rsrc source input 50"]
    previous = "input"
    for index in range(cells):
        r_left = f"n{index}_rl"
        center = f"n{index}_c"
        l_right = f"n{index}_lr"
        output = "output" if index == cells - 1 else f"n{index + 1}_in"
        lines.extend([
            f"R{index}a {previous} {r_left} {half_resistance:.17g}",
            f"L{index}a {r_left} {center} {half_inductance:.17g}",
            f"C{index} {center} 0 {capacitance:.17g}",
            f"G{index} {center} 0 {center} 0 {conductance:.17g}",
            f"L{index}b {center} {l_right} {half_inductance:.17g}",
            f"R{index}b {l_right} {output} {half_resistance:.17g}"
        ])
        previous = output
    lines.extend([
        "Rload output 0 50",
        ".control",
        "set numdgt=17",
        "set wr_vecnames",
        "set wr_singlescale",
        f"ac lin {len(frequencies_hz)} {frequencies_hz[0]:.17g} {frequencies_hz[-1]:.17g}",
        "wrdata result.dat v(input) v(output)",
        "quit",
        ".endc",
        ".end"
    ])
    return "\n".join(lines) + "\n"


def run_ngspice(executable, model, frequencies_hz, cells):
    section = model["elements"][0]
    with tempfile.TemporaryDirectory(prefix="lanescope-line-") as temporary:
        directory = pathlib.Path(temporary)
        netlist = directory / "line.cir"
        netlist.write_text(ngspice_netlist(section, frequencies_hz, cells), encoding="utf-8")
        process = subprocess.run([executable, "-b", netlist.name], cwd=directory,
                                 text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                 timeout=120, check=False)
        if process.returncode != 0:
            raise RuntimeError(f"ngspice failed with exit {process.returncode}: {process.stdout[-1000:]}")
        result_path = directory / "result.dat"
        if not result_path.is_file():
            raise RuntimeError("ngspice did not create result.dat")
        rows = []
        for raw in result_path.read_text(encoding="utf-8").splitlines():
            fields = raw.split()
            if not fields or fields[0].lower() == "frequency":
                continue
            if len(fields) != 5:
                raise RuntimeError(f"unexpected ngspice row with {len(fields)} fields")
            frequency, vin_re, vin_im, vout_re, vout_im = map(float, fields)
            rows.append({"frequencyHz": frequency,
                         "s": [[vin_re - 1, vin_im], [vout_re, vout_im]]})
        if len(rows) != len(frequencies_hz):
            raise RuntimeError(f"ngspice returned {len(rows)} rows, expected {len(frequencies_hz)}")
        version_process = subprocess.run([executable, "-v"], text=True, stdout=subprocess.PIPE,
                                         stderr=subprocess.STDOUT, timeout=30, check=False)
        match = re.search(r"ngspice-(\d+)", version_process.stdout)
        version = f"ngspice-{match.group(1)}" if match else "unrecognized ngspice version"
        return {"version": version, "exitStatus": process.returncode, "cells": cells, "rows": rows}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vectors", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--ngspice", required=True)
    arguments = parser.parse_args()
    record = json.loads(pathlib.Path(arguments.vectors).read_text(encoding="utf-8"))
    distributed = record["distributedLine"]
    python_rows = independent_s(distributed["model"], distributed["frequenciesHz"])
    python_error = maximum_error(distributed["s"], python_rows)
    spice = run_ngspice(arguments.ngspice, distributed["model"], distributed["frequenciesHz"], 1024)
    spice_rows = []
    js_rows = []
    frequency_error_hz = 0.0
    for index, row in enumerate(spice["rows"]):
        frequency_error_hz = max(frequency_error_hz, abs(row["frequencyHz"] - distributed["frequenciesHz"][index]))
        spice_rows.append(row["s"])
        js_rows.append(distributed["s"][index][:2])
    spice_error = maximum_error(js_rows, spice_rows)
    output = {
        "schema": "lanescope-line-reference-v1",
        "python": {"version": f"Python {'.'.join(map(str, __import__('sys').version_info[:3]))}",
                   "exitStatus": 0, "maximumComplexError": python_error},
        "ngspice": {"version": spice["version"], "exitStatus": spice["exitStatus"],
                    "cells": spice["cells"], "maximumComplexError": spice_error,
                    "maximumFrequencyErrorHz": frequency_error_hz},
        "commands": [
            "python validation/line/reference.py --vectors validation/line/vectors.json --output validation/line/reference.json --ngspice <executable>",
            "ngspice -b line.cir"
        ]
    }
    pathlib.Path(arguments.output).write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
