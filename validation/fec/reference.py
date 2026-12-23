import hashlib
import json
import sys

FIELD_ORDER = 1024
FIELD_PERIOD = 1023
PRIMITIVE_POLYNOMIAL = 0x409
DATA_SYMBOLS = 514
PARITY_SYMBOLS = 30
CODEWORD_SYMBOLS = 544


def multiply(left, right):
    product = 0
    a = left
    b = right
    while b:
        if b & 1:
            product ^= a
        b >>= 1
        a <<= 1
        if a & FIELD_ORDER:
            a ^= PRIMITIVE_POLYNOMIAL
    return product


def power(value, exponent):
    result = 1
    base = value
    count = exponent % FIELD_PERIOD
    while count:
        if count & 1:
            result = multiply(result, base)
        base = multiply(base, base)
        count >>= 1
    return result


def alpha(exponent):
    return power(2, exponent)


def divide(left, right):
    if right == 0:
        raise ZeroDivisionError('GF division by zero')
    return multiply(left, power(right, FIELD_PERIOD - 1))


def polynomial_product(left, right):
    output = [0] * (len(left) + len(right) - 1)
    for left_index, left_value in enumerate(left):
        for right_index, right_value in enumerate(right):
            output[left_index + right_index] ^= multiply(left_value, right_value)
    return output


def generator_polynomial():
    result = [1]
    for root in range(PARITY_SYMBOLS):
        result = polynomial_product(result, [1, alpha(root)])
    return result


GENERATOR = generator_polynomial()


def encode(data):
    work = list(data) + [0] * PARITY_SYMBOLS
    for offset in range(DATA_SYMBOLS):
        leading = work[offset]
        if leading:
            for term, coefficient in enumerate(GENERATOR):
                work[offset + term] ^= multiply(leading, coefficient)
    return list(data) + work[DATA_SYMBOLS:]


def evaluate_descending(coefficients, point):
    total = 0
    for coefficient in coefficients:
        total = multiply(total, point) ^ coefficient
    return total


def syndromes(codeword):
    return [evaluate_descending(codeword, alpha(root)) for root in range(PARITY_SYMBOLS)]


def locator(sequence):
    current = [1] + [0] * PARITY_SYMBOLS
    previous = [1] + [0] * PARITY_SYMBOLS
    degree = 0
    gap = 1
    prior_delta = 1
    for step, syndrome in enumerate(sequence):
        delta = syndrome
        for index in range(1, degree + 1):
            delta ^= multiply(current[index], sequence[step - index])
        if delta == 0:
            gap += 1
            continue
        saved = current[:]
        ratio = divide(delta, prior_delta)
        for index in range(PARITY_SYMBOLS + 1 - gap):
            current[index + gap] ^= multiply(ratio, previous[index])
        if 2 * degree <= step:
            degree = step + 1 - degree
            previous = saved
            prior_delta = delta
            gap = 1
        else:
            gap += 1
    return current[:degree + 1], degree


def evaluate_ascending(coefficients, point):
    total = 0
    factor = 1
    for coefficient in coefficients:
        total ^= multiply(coefficient, factor)
        factor = multiply(factor, point)
    return total


def error_positions(coefficients):
    found = []
    for position in range(CODEWORD_SYMBOLS):
        polynomial_power = CODEWORD_SYMBOLS - 1 - position
        if evaluate_ascending(coefficients, alpha(-polynomial_power)) == 0:
            found.append(position)
    return found


def magnitudes(sequence, positions):
    size = len(positions)
    augmented = []
    for row in range(size):
        values = []
        for position in positions:
            polynomial_power = CODEWORD_SYMBOLS - 1 - position
            values.append(alpha(polynomial_power * row))
        augmented.append(values + [sequence[row]])
    for column in range(size):
        pivot = next((row for row in range(column, size) if augmented[row][column]), None)
        if pivot is None:
            return None
        augmented[column], augmented[pivot] = augmented[pivot], augmented[column]
        divisor = augmented[column][column]
        augmented[column] = [divide(value, divisor) for value in augmented[column]]
        for row in range(size):
            if row == column or augmented[row][column] == 0:
                continue
            factor = augmented[row][column]
            augmented[row] = [value ^ multiply(factor, pivot_value) for value, pivot_value in zip(augmented[row], augmented[column])]
    return [row[-1] for row in augmented]


def decode(received):
    before = syndromes(received)
    if not any(before):
        return {'status': 'clean', 'positions': [], 'data': received[:DATA_SYMBOLS]}
    coefficients, degree = locator(before)
    if degree == 0 or degree > 15:
        return {'status': 'uncorrectable', 'positions': [], 'data': received[:DATA_SYMBOLS]}
    positions = error_positions(coefficients)
    if len(positions) != degree:
        return {'status': 'uncorrectable', 'positions': [], 'data': received[:DATA_SYMBOLS]}
    values = magnitudes(before, positions)
    if values is None:
        return {'status': 'uncorrectable', 'positions': [], 'data': received[:DATA_SYMBOLS]}
    corrected = received[:]
    for position, value in zip(positions, values):
        corrected[position] ^= value
    if any(syndromes(corrected)):
        return {'status': 'uncorrectable', 'positions': [], 'data': received[:DATA_SYMBOLS]}
    return {'status': 'corrected', 'positions': positions, 'data': corrected[:DATA_SYMBOLS]}


def digest(symbols):
    payload = b''.join(int(symbol).to_bytes(2, 'little') for symbol in symbols)
    return hashlib.sha256(payload).hexdigest()


def run_case(item):
    codeword = encode(item['data'])
    received = codeword[:]
    for position, value in zip(item['errorPositions'], item['errorValues']):
        received[position] ^= value
    result = decode(received)
    return {
        'parity': codeword[DATA_SYMBOLS:],
        'syndromes': syndromes(codeword),
        'status': result['status'],
        'positions': result['positions'],
        'dataDigest': digest(result['data'])
    }


def main():
    if len(sys.argv) != 3:
        raise SystemExit('usage: reference.py vectors.json reference.json')
    with open(sys.argv[1], 'r', encoding='utf-8') as source:
        vectors = json.load(source)
    output = {
        'python': sys.version.split()[0],
        'implementation': 'independent polynomial-basis GF arithmetic without tables',
        'cases': [run_case(item) for item in vectors['cases']]
    }
    with open(sys.argv[2], 'w', encoding='utf-8', newline='\n') as destination:
        json.dump(output, destination, indent=2)
        destination.write('\n')


if __name__ == '__main__':
    main()
