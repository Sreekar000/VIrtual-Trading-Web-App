"""Chronological evaluation for the daily direction engine."""

from collections import deque

import numpy as np
from sklearn.base import clone
from sklearn.metrics import balanced_accuracy_score, brier_score_loss
from threadpoolctl import threadpool_limits

from ..training import TrainingResult, estimator, evaluate, factories, heldout_importance, scores
from .data import FEATURES, prepare, split

SEARCH = {
    "Logistic Regression": [{"alpha": 10.0}, {"alpha": 1.0}],
    "Random Forest": [{"max_depth": 3, "n_estimators": 70}, {"max_depth": 5, "n_estimators": 70}],
    "XGBoost": [{"max_depth": 2, "n_estimators": 70}, {"max_depth": 3, "n_estimators": 70}],
}


def matrix(rows):
    return np.asarray([row.observation.values for row in rows]), np.asarray([row.label for row in rows])


def metrics(labels, probabilities):
    return {**evaluate(labels, probabilities),
            "balancedAccuracy": float(balanced_accuracy_score(labels, probabilities >= 0.5))}


def frequencies(rows, history, initial):
    """Rolling recent directions as known just before each observation date."""
    known = deque(maxlen=126)
    outcomes = iter(sorted(history, key=lambda row: row.outcome))
    candidate = next(outcomes, None)
    result = []
    for row in rows:
        while candidate and candidate.outcome < row.observation.at:
            known.append(candidate.label)
            candidate = next(outcomes, None)
        result.append((sum(known) + 1) / (len(known) + 2) if known else initial)
    return np.asarray(result)


def tuning_folds(train):
    for start, end in ((0.50, 0.75), (0.75, 1.0)):
        lower, upper = int(len(train) * start), int(len(train) * end)
        fit = [row for row in train[:lower] if row.outcome < train[lower].observation.at]
        check = [row for row in train[lower:upper] if upper == len(train) or row.outcome < train[upper].observation.at]
        if len(fit) >= 40 and len(check) >= 10 and len({row.label for row in fit}) == 2:
            yield matrix(fit), matrix(check)


def gate(performance, baselines):
    return performance["rocAuc"] is not None and performance["rocAuc"] >= 0.53 \
        and performance["balancedAccuracy"] >= 0.53 \
        and all(performance["brier"] <= baseline["brier"] - 0.005 for baseline in baselines.values())


def independent_check(rows, labels, probabilities, majority, frequency):
    positions = []
    through = None
    for index, row in enumerate(rows):
        if through is None or row.observation.at > through:
            positions.append(index)
            through = row.outcome
    actual = labels[positions]
    candidate = float(brier_score_loss(actual, probabilities[positions]))
    baseline = min(float(brier_score_loss(actual, np.full(len(positions), majority))),
                   float(brier_score_loss(actual, frequency[positions])))
    up = int(actual.sum())
    return {"total": len(positions), "positive": up, "nonPositive": len(positions) - up,
            "modelBrier": candidate, "bestBaselineBrier": baseline,
            "passed": len(positions) >= 8 and min(up, len(positions) - up) >= 2 and candidate < baseline}


def train(payload, progress=lambda stage: None):
    progress("PREPARING_FEATURES")
    samples, summary, fingerprint = prepare(payload)
    parts = split(samples, summary)
    x_train, y_train = matrix(parts["train"])
    x_validation, y_validation = matrix(parts["validation"])
    prevalence = float(y_train.mean())
    majority = float(prevalence >= 0.5)
    candidates, unavailable = factories()
    folds = list(tuning_folds(parts["train"]))
    fitted = []
    tables = []
    with threadpool_limits(limits=1):
        for name, alternatives in SEARCH.items():
            if name not in candidates:
                continue
            progress(name)
            prototype = estimator(name, candidates[name])
            model_step = prototype.steps[-1][0]
            options = []
            for overrides in alternatives:
                candidate = clone(prototype).set_params(**{f"{model_step}__{key}": value for key, value in overrides.items()})
                errors = [brier_score_loss(y_next, scores(clone(candidate).fit(x_fit, y_fit), x_next))
                          for (x_fit, y_fit), (x_next, y_next) in folds]
                options.append((float(np.mean(errors)) if errors else None, candidate, overrides))
            tuning_score, model, overrides = min(options, key=lambda item: item[0] if item[0] is not None else float("inf"))
            fitted_model = model.fit(x_train, y_train)
            validation = metrics(y_validation, scores(fitted_model, x_validation))
            tables.append({"algorithm": name, "parameters": overrides, "tuningBrier": tuning_score,
                           "folds": len(folds), "validation": validation})
            fitted.append((validation["brier"], name, fitted_model, validation))

        progress("EVALUATING_HOLDOUT")
        _, name, model, validation = min(fitted, key=lambda item: item[0])
        x_test, y_test = matrix(parts["test"])
        probabilities = scores(model, x_test)
        test = metrics(y_test, probabilities)
        baselines = {}
        independent = {}
        for key, labels, predicted in (("validation", y_validation, scores(model, x_validation)),
                                       ("test", y_test, probabilities)):
            frequency = frequencies(parts[key], samples, prevalence)
            baselines[key] = {
                "Majority class": metrics(labels, np.full(len(labels), majority)),
                "Historical frequency": metrics(labels, frequency),
            }
            independent[key] = independent_check(parts[key], labels, predicted, majority, frequency)
        approved = (gate(validation, baselines["validation"]) and gate(test, baselines["test"])
                    and all(part["passed"] for part in independent.values()))
        # Importance is descriptive validation evidence. The test is never used for feature or model selection.
        importance = heldout_importance(model, x_validation, y_validation, feature_names=FEATURES)
    history = [{"date": row.observation.at.isoformat(), "outcomeDate": row.outcome.isoformat(), "returnPercent": row.change * 100,
                "actualUp": bool(row.label), "upProbability": float(probability) if approved else None}
               for row, probability in zip(parts["test"], probabilities)]
    return TrainingResult(
        {"algorithm": name, "dataset": summary, "datasetFingerprint": fingerprint, "candidates": tables,
         "validation": validation, "test": test, "baselines": baselines, "independent": independent,
         "importance": importance, "history": history,
         "runtimeNotice": unavailable, "validationStatus": "APPROVED" if approved else "RESEARCH_ONLY"},
        {"features": FEATURES, "model": model}
    )
