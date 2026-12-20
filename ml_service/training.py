from dataclasses import dataclass
import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, average_precision_score, brier_score_loss, confusion_matrix,
                             f1_score, precision_score, recall_score, roc_auc_score)
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from .analysis import group_statistics, recommendations
from .dataset import prepare, split_details, split_samples
from .features import FEATURES, OutcomeHistory, history_records, matrix

SEED = 23
PARAMS = {
    "Majority baseline": {"strategy": "prior"},
    "Logistic Regression": {"max_iter": 500, "random_state": SEED},
    "Random Forest": {"n_estimators": 120, "max_depth": 5, "min_samples_leaf": 10, "n_jobs": 1, "random_state": SEED},
    "XGBoost": {"n_estimators": 100, "max_depth": 3, "learning_rate": 0.05, "min_child_weight": 5,
                "subsample": 0.8, "colsample_bytree": 0.8, "reg_lambda": 4, "reg_alpha": 0.5, "n_jobs": 1,
                "random_state": SEED, "eval_metric": "logloss", "tree_method": "hist"}
}


def factories():
    models = {"Majority baseline": DummyClassifier, "Logistic Regression": LogisticRegression,
              "Random Forest": RandomForestClassifier}
    try:
        from xgboost import XGBClassifier
    except (ImportError, OSError):
        return models, "XGBoost is unavailable in this runtime."
    except Exception as error:
        if error.__class__.__name__ != "XGBoostError":
            raise
        return models, "XGBoost's native runtime could not load."
    models["XGBoost"] = XGBClassifier
    return models, None


def estimator(name, constructor):
    model = constructor(**PARAMS[name])
    preprocess = SimpleImputer(strategy="median", keep_empty_features=True, add_indicator=True)
    return make_pipeline(preprocess, StandardScaler(), model) if name == "Logistic Regression" else make_pipeline(preprocess, model)


def evaluate(labels, scores):
    scores = np.asarray(scores)
    predicted = scores >= 0.5
    both = len(np.unique(labels)) == 2
    bins = np.minimum((scores * 5).astype(int), 4)
    calibration = []
    for index in range(5):
        mask = bins == index
        if mask.any():
            calibration.append({"lower": index / 5, "upper": (index + 1) / 5, "count": int(mask.sum()),
                                "meanProbability": float(scores[mask].mean()), "observedPositiveRate": float(labels[mask].mean())})
    return {
        "accuracy": float(accuracy_score(labels, predicted)),
        "precision": float(precision_score(labels, predicted, zero_division=0)),
        "recall": float(recall_score(labels, predicted, zero_division=0)),
        "f1": float(f1_score(labels, predicted, zero_division=0)),
        "rocAuc": float(roc_auc_score(labels, scores)) if both else None,
        "prAuc": float(average_precision_score(labels, scores)) if both else None,
        "brier": float(brier_score_loss(labels, scores)),
        "confusionMatrix": confusion_matrix(labels, predicted, labels=[0, 1]).tolist(),
        "calibration": calibration
    }


def scores(model, inputs):
    result = model.predict_proba(inputs)[:, 1]
    if not np.all(np.isfinite(result)) or np.any(result < 0) or np.any(result > 1):
        raise ValueError("Invalid model probabilities.")
    return result


def walk_forward(rows, history, name, constructor):
    dates = sorted({row.at for row in rows})
    bounds = [len(dates) * i // 10 for i in (5, 6, 7, 8, 10)]
    folds = []
    for start, stop in zip(bounds, bounds[1:]):
        if start >= stop or start >= len(dates):
            continue
        lower = dates[start]
        upper = dates[stop] if stop < len(dates) else None
        growing = [row for row in rows if row.at < lower and row.exit_at < lower]
        forward = [row for row in rows if row.at >= lower and (upper is None or row.exit_at < upper)]
        if len(growing) < 35 or len(forward) < 10 or len({row.label for row in growing}) < 2 or len({row.label for row in forward}) < 2:
            continue
        x_train, y_train = matrix(growing, history)
        x_next, y_next = matrix(forward, history)
        model = estimator(name, constructor).fit(x_train, y_train)
        folds.append({"training": split_details(growing), "evaluation": split_details(forward),
                      "metrics": evaluate(y_next, scores(model, x_next))})
    return folds


def heldout_importance(model, inputs, labels, feature_names=FEATURES):
    perm = permutation_importance(model, inputs, labels, scoring="neg_brier_score", n_repeats=8,
                                  random_state=SEED, n_jobs=1)
    transformed = model[0].get_feature_names_out(feature_names)
    final = model[-1]
    native = dict(zip(transformed, final.feature_importances_)) if hasattr(final, "feature_importances_") else {}
    ordered = sorted(zip(feature_names, perm.importances_mean, perm.importances_std),
                     key=lambda values: values[1], reverse=True)
    return [{"feature": feature, "brierIncrease": float(avg), "std": float(std),
             "nativeImportance": float(native[feature]) if feature in native else None}
            for feature, avg, std in ordered[:12] if avg > 0]


@dataclass(frozen=True)
class TrainingResult:
    report: dict
    artifact: dict


def train(payload):
    samples, dataset = prepare(payload)
    parts, dataset = split_samples(samples, dataset)
    records = history_records(samples)
    history = OutcomeHistory(records)
    constructors, optional_message = factories()
    fit_x, fit_y = matrix(parts["training"], history)
    val_x, val_y = matrix(parts["validation"], history)
    results, fitted = {}, {}
    with threadpool_limits(limits=1):
        for name, constructor in constructors.items():
            model = estimator(name, constructor).fit(fit_x, fit_y)
            fitted[name] = model
            results[name] = {"hyperparameters": PARAMS[name], "validation": evaluate(val_y, scores(model, val_x))}
        selected = min((name for name in fitted if name != "Majority baseline"),
                       key=lambda name: (results[name]["validation"]["brier"], -results[name]["validation"]["f1"]))
        model = fitted[selected]
        forward = walk_forward(parts["training"] + parts["validation"], history, selected, constructors[selected])
        importance = heldout_importance(model, val_x, val_y)
        test_x, test_y = matrix(parts["test"], history)
        final = evaluate(test_y, scores(model, test_x))
        baseline = evaluate(test_y, scores(fitted["Majority baseline"], test_x))
    val_model = results[selected]["validation"]
    val_baseline = results["Majority baseline"]["validation"]
    passed = (val_model["brier"] < val_baseline["brier"] and val_model["rocAuc"] > 0.5
              and final["brier"] < baseline["brier"] and final["rocAuc"] > 0.5)
    profiles = {sample.profile_id: sample.profile for sample in samples}
    report = {
        "name": "Positive strategy outcome classifier", "algorithm": selected,
        "validationStatus": "PASSED_HOLDOUT_GATE" if passed else "RESEARCH_ONLY",
        "dataset": dataset, "candidates": results, "finalTest": final, "finalTestBaseline": baseline,
        "walkForward": forward, "featureImportance": importance, "historical": group_statistics(samples),
        "profiles": profiles, "recommendations": recommendations(parts),
        "optionalAlgorithmNote": optional_message
    }
    return TrainingResult(report, {"model": model, "history": records, "features": FEATURES})
