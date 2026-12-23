import json
import sys

import numpy as np
import skrf as rf


def network(data):
    frequency = rf.Frequency.from_f(np.asarray(data["frequenciesHz"], dtype=float), unit="Hz")
    s = np.asarray(data["s"], dtype=float)
    complex_s = s[..., 0] + 1j * s[..., 1]
    ordered = np.empty((complex_s.shape[0], 2, 2), dtype=complex)
    ordered[:, 0, 0] = complex_s[:, 0]
    ordered[:, 1, 0] = complex_s[:, 1]
    ordered[:, 0, 1] = complex_s[:, 2]
    ordered[:, 1, 1] = complex_s[:, 3]
    return rf.Network(frequency=frequency, s=ordered, z0=data["referenceOhm"])


def rows(value):
    result = []
    for matrix in value.s:
        ordered = [matrix[0, 0], matrix[1, 0], matrix[0, 1], matrix[1, 1]]
        result.append([[float(item.real), float(item.imag)] for item in ordered])
    return result


case = json.load(sys.stdin)
left = network(case["left"])
dut = network(case["dut"])
right = network(case["right"])
measured = left ** dut ** right
recovered = left.inv ** measured ** right.inv
json.dump({
    "python": sys.version.split()[0],
    "scikitRf": rf.__version__,
    "measured": rows(measured),
    "recovered": rows(recovered),
}, sys.stdout, separators=(",", ":"), allow_nan=False)
