"""Chronological four-cluster market regimes with objective descriptions."""

from dataclasses import dataclass

import numpy as np
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import adjusted_rand_score, silhouette_score
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from .data import FEATURES

COLUMNS = [FEATURES.index(name) for name in (
    "return5", "return21", "return63", "macd12_26", "sma20_distance", "volatility20", "atr14",
    "relative_volume20", "bollinger_width", "drawdown63", "market_structure"
)]
SEED = 37


@dataclass(frozen=True)
class RegimeModel:
    scaler: StandardScaler
    model: KMeans
    labels: tuple
    centers: np.ndarray

    def predict(self, values):
        with threadpool_limits(limits=1):
            return self.model.predict(self.scaler.transform(values))


def describe(center, median_volatility):
    trend = np.mean(center[[1, 2, 4]])
    label = "Bullish trend" if trend > .018 else "Bearish trend" if trend < -.018 else "Sideways consolidation"
    risk = "High volatility" if center[5] >= 1.25 * median_volatility and center[5] > 0 else "Typical or low volatility"
    return label, risk


def fit(values):
    if len(values) < 80 or len(np.unique(values, axis=0)) < 8:
        return None
    scaler = StandardScaler().fit(values)
    normalized = scaler.transform(values)
    with threadpool_limits(limits=1):
        model = KMeans(n_clusters=4, n_init=10, random_state=SEED).fit(normalized)
    counts = np.bincount(model.labels_, minlength=4)
    if min(counts) < 3:
        return None
    centers = scaler.inverse_transform(model.cluster_centers_)
    median = np.median(values[:, 5])
    return RegimeModel(scaler, model, tuple(describe(center, median) for center in centers), centers)


def past_contexts(data, anchors):
    """Only refit at completed 63-session boundaries, before the queried observation."""
    values = data.features[:, COLUMNS]
    models = {}
    for anchor in anchors:
        boundary = anchor // 63 * 63
        if boundary not in models:
            past = values[:boundary]
            models[boundary] = fit(past[np.isfinite(past).all(axis=1)])
        model = models[boundary]
        if model is None or not np.isfinite(values[anchor]).all():
            yield None
        else:
            cluster = int(model.predict(values[[anchor]])[0])
            yield model.labels[cluster]


def regime_report(data):
    as_of = data.dates[-1].isoformat()
    base = {"status": "INSUFFICIENT_DATA", "symbol": data.symbol, "asOf": as_of}
    values = data.features[:, COLUMNS]
    eligible = np.flatnonzero(np.isfinite(values).all(axis=1))
    training_end, stability_end = int(len(values) * .60), int(len(values) * .80)
    past = eligible[eligible < training_end]
    later = eligible[eligible >= training_end]
    if len(later) < 25 or later[-1] != len(values) - 1:
        return base
    model = fit(values[past])
    if model is None:
        return base
    classifications = model.predict(values[later])
    standardized = model.scaler.transform(values[later])
    pca = PCA(n_components=2).fit(model.scaler.transform(values[past]))
    points = pca.transform(standardized)
    active = int(classifications[-1])
    holdout = len(later) > len(set(classifications)) > 1
    comparison = eligible[(eligible >= training_end) & (eligible < stability_end)]
    final = eligible[eligible >= stability_end]
    comparison_model = fit(values[comparison])
    stability = (float(adjusted_rand_score(model.predict(values[final]), comparison_model.predict(values[final])))
                 if comparison_model is not None and len(final) >= 25 else None)
    distance = [np.linalg.norm(a - b) for i, a in enumerate(model.model.cluster_centers_)
                for b in model.model.cluster_centers_[i + 1:]]
    clusters = []
    for cluster, (trend, volatility) in enumerate(model.labels):
        indexes = later[classifications == cluster]
        known = indexes[np.isfinite(data.outcomes[indexes, 2])]
        clusters.append({"id": cluster, "trend": trend, "volatility": volatility, "count": len(indexes),
                         "meanForward21": float(data.outcomes[known, 2].mean()) if len(known) else None,
                         "annualizedVolatility": float(values[indexes, 5].mean() * np.sqrt(252) * 100) if len(indexes) else None,
                         "description": {FEATURES[column]: float(value) for column, value in zip(COLUMNS, model.centers[cluster])}})
    timeline = [{"date": data.dates[index].isoformat(), "id": int(cluster)}
                for index, cluster in zip(later, classifications)]
    transitions = [{"date": row["date"], "from": timeline[i-1]["id"], "to": row["id"]}
                   for i, row in enumerate(timeline)
                   if i and later[i] == later[i-1] + 1 and row["id"] != timeline[i-1]["id"]]
    return {**base, "status": "AVAILABLE", "current": clusters[active], "clusters": clusters,
            "trainingThrough": data.dates[past[-1]].isoformat(), "classified": len(later),
            "silhouette": float(silhouette_score(standardized, classifications)) if holdout else None,
            "separation": float(min(distance)), "stability": stability, "transitions": transitions,
            "points": [{"date": row["date"], "id": row["id"], "x": float(point[0]), "y": float(point[1])}
                       for row, point in zip(timeline, points)], "timeline": timeline}
