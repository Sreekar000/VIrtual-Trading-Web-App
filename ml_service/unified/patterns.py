"""Independent nearest neighbours and expanding historical benchmarks."""

import numpy as np
from sklearn.preprocessing import StandardScaler

from .data import FEATURES, HORIZONS

WIDTH = 21
K = 8
MIN_POOL = 50
NEUTRAL = 0.1


def matches(data, anchor, k=K):
    if not np.isfinite(data.features[anchor, :-1]).all():
        return [], np.asarray([]), np.asarray([], dtype=int)
    rows = np.arange(max(0, anchor - WIDTH))
    rows = rows[np.isfinite(data.features[rows, :-1]).all(axis=1) & np.isfinite(data.outcomes[rows, -1])]
    if len(rows) < MIN_POOL:
        return [], np.asarray([]), rows
    eligible = data.features[rows, :-1]
    scaler = StandardScaler().fit(eligible)
    reference = scaler.transform(data.features[[anchor], :-1])[0]
    distances = np.sqrt(np.mean((scaler.transform(eligible) - reference) ** 2, axis=1))
    chosen = []
    for position in np.lexsort((rows, distances)):
        index = int(rows[position])
        if all(abs(index - other) > WIDTH for other, _ in chosen):
            chosen.append((index, float(distances[position])))
            if len(chosen) == k:
                break
    return chosen, reference, rows


def statistics(values):
    return [{"sessions": horizon, "positive": float(np.mean(column > NEUTRAL)),
             "negative": float(np.mean(column < -NEUTRAL)), "neutral": float(np.mean(np.abs(column) <= NEUTRAL)),
             "mean": float(np.mean(column)), "median": float(np.median(column)),
             "best": float(np.max(column)), "worst": float(np.min(column)), "distribution": column.tolist()}
            for horizon, column in zip(HORIZONS, values.T)]


def validation(data, anchor):
    final = anchor - WIDTH
    estimates, baseline, actual = [], [], []
    for point in range(max(final - 12 * (WIDTH + 1), int(len(data.dates) * .65)), final, WIDTH + 1):
        chosen, _, pool = matches(data, point)
        if len(chosen) < 4 or not np.isfinite(data.outcomes[point]).all():
            continue
        estimates.append(data.outcomes[[item[0] for item in chosen]].mean(axis=0))
        baseline.append(data.outcomes[pool].mean(axis=0))
        actual.append(data.outcomes[point])
    if not actual:
        return []
    observed = np.asarray(actual)
    return [{"sessions": horizon, "cases": len(actual),
             "neighbourMae": float(np.mean(np.abs(np.asarray(estimates)[:, i] - observed[:, i]))),
             "baselineMae": float(np.mean(np.abs(np.asarray(baseline)[:, i] - observed[:, i])))}
            for i, horizon in enumerate(HORIZONS)]


def pattern_report(data):
    anchor = len(data.dates) - 1
    chosen, _, pool = matches(data, anchor)
    summary = {"symbol": data.symbol, "asOf": data.dates[anchor].isoformat(), "eligible": len(pool),
               "independent": len(chosen), "status": "AVAILABLE" if len(chosen) >= 4 else "INSUFFICIENT_DATA"}
    if len(chosen) < 4:
        return summary
    rows = np.array([index for index, _ in chosen])
    diagnostics = []
    for index, distance in chosen:
        values, latest = data.features[index, :-1], data.features[anchor, :-1]
        diagnostics.append({"date": data.dates[index].isoformat(), "similarity": 100 / (1 + distance),
                            "returns": data.outcomes[index].tolist(), "outcomeThrough": data.dates[index + WIDTH].isoformat(),
                            "features": [{"name": name, "match": float(value), "current": float(current)}
                                         for name, value, current in zip(FEATURES[:-1], values, latest)]})
    return {**summary, "matches": diagnostics, "statistics": statistics(data.outcomes[rows]),
            "baseline": statistics(data.outcomes[pool]), "validation": validation(data, anchor)}
