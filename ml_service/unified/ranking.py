"""Strategy-return ranking with grouped chronological evaluation and costs."""

from dataclasses import dataclass
from datetime import date
from math import comb

import numpy as np
from scipy.stats import rankdata
from sklearn.ensemble import RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.pipeline import make_pipeline
from threadpoolctl import threadpool_limits

from ..dataset import DataError, InsufficientData, numeric
from ..training import TrainingResult
from ..registry import ArtifactError
from .data import FEATURES as TECHNICAL, market
from .patterns import matches
from .regimes import classify_holdout, past_contexts

SCHEMA = "strategy-ranking-1"
HORIZON = 21
STRATEGIES = ("sma-crossover", "ema-crossover", "rsi", "macd", "bollinger-bands", "fibonacci-retracement",
              "momentum", "volume-breakout", "price-vs-moving-average", "support-resistance")
IDS = STRATEGIES + ("cash",)
FEATURES = TECHNICAL + ("regime_bull", "regime_bear", "regime_high_vol", "pattern_mean_21",
                         "pattern_positive_21", "pattern_count", "prior_strategy_return", "prior_strategy_activity") + IDS
SEED = 37


@dataclass(frozen=True)
class Group:
    anchor: int
    outcomes: tuple
    buy_hold: float

    @property
    def target(self):
        return [item["net"] for item in self.outcomes] + [0.0]


def label_groups(payload, data):
    raw = payload.get("samples")
    if not isinstance(raw, list) or len(raw) > 225:
        raise DataError("Expected a bounded set of complete strategy groups.")
    result = []
    prior = -1
    for row in raw:
        index = row.get("anchor")
        if (type(index) is not int or not prior < index < len(data.dates) - HORIZON - 1
                or data.segments[index] != data.segments[index + HORIZON]):
            raise DataError("Strategy labels must stay within chronological segments.")
        source = row.get("outcomes")
        if not isinstance(source, list) or len(source) != len(STRATEGIES):
            raise DataError("Every date must contain all ten strategies.")
        checked = []
        for key, outcome in zip(STRATEGIES, source):
            if not isinstance(outcome, dict) or outcome.get("strategyId") != key:
                raise DataError("The strategy catalog does not match the trained schema.")
            record = {field: numeric(outcome.get(field)) for field in ("net", "trades", "wins", "grossProfit", "grossLoss", "drawdown")}
            if (not 0 <= record["wins"] <= record["trades"] <= HORIZON
                    or record["trades"] == 0 and record["net"] != 0
                    or min(record["grossProfit"], record["grossLoss"], record["drawdown"]) < 0):
                raise DataError("Strategy outcome totals are inconsistent.")
            checked.append(record)
        result.append(Group(index, tuple(checked), numeric(row.get("buyHold"))))
        prior = index
    return result


def split_groups(groups):
    first, second = len(groups) * 3 // 5, len(groups) * 4 // 5
    train, validation, test = groups[:first], groups[first:second], groups[second:]
    if validation:
        train = [group for group in train if group.anchor + HORIZON < validation[0].anchor]
    if test:
        validation = [group for group in validation if group.anchor + HORIZON < test[0].anchor]
    return train, validation, test


def independent(groups):
    chosen, through = [], -1
    for index, group in enumerate(groups):
        if group.anchor > through:
            chosen.append(index)
            through = group.anchor + HORIZON
    return np.asarray(chosen, dtype=int)


def regime_strategy_evidence(data, groups):
    """Compare completed, non-overlapping windows that started under today's display regime."""
    result = {"status": "INSUFFICIENT_DATA", "trend": None, "volatility": None, "windows": 0,
              "horizon": HORIZON, "minWindows": 8, "minActive": 3, "buyHoldMean": None,
              "cashMean": 0, "strategies": []}
    classified = classify_holdout(data)
    if classified is None:
        return result
    model, _, later, classes = classified
    description = model.labels[classes[-1]]
    matches = {anchor for anchor, cluster in zip(later, classes) if model.labels[cluster] == description}
    latest = len(data.dates) - 1
    matching = [group for group in groups if group.anchor in matches and group.anchor + HORIZON < latest]
    paired = [matching[index] for index in independent(matching)]
    result.update(trend=description[0], volatility=description[1], windows=len(paired))
    if len(paired) < result["minWindows"]:
        return result
    strategies = []
    for index, key in enumerate(STRATEGIES):
        outcomes = [window.outcomes[index] for window in paired]
        active = sum(item["trades"] > 0 for item in outcomes)
        if active >= result["minActive"]:
            strategies.append({"strategyId": key, "activeWindows": active,
                               "positiveWindows": sum(item["net"] > 0 for item in outcomes),
                               "meanNet": float(np.mean([item["net"] for item in outcomes]))})
    strategies.sort(key=lambda item: -item["meanNet"])
    return {**result, "status": "AVAILABLE" if strategies else result["status"],
            "buyHoldMean": float(np.mean([window.buy_hold for window in paired])),
            "from": data.dates[paired[0].anchor].isoformat(),
            "through": data.dates[paired[-1].anchor + HORIZON].isoformat(),
            "strategies": strategies[:3]}


def inputs(data, groups, anchors, regimes):
    vectors = []
    for anchor, regime in zip(anchors, regimes):
        past = [group for group in groups if group.anchor + HORIZON < anchor]
        neighbors, _, _ = matches(data, anchor)
        returns = data.outcomes[[index for index, _ in neighbors], 2]
        context = [
            np.nan if regime is None else int(regime[0] == "Bullish trend"),
            np.nan if regime is None else int(regime[0] == "Bearish trend"),
            np.nan if regime is None else int(regime[1] == "High volatility"),
            np.mean(returns) if len(returns) >= 4 else np.nan,
            np.mean(returns > .1) if len(returns) >= 4 else np.nan,
            len(returns)
        ]
        averages = np.mean([group.target for group in past], axis=0) if past else np.full(len(IDS), np.nan)
        activity = np.mean([[item["trades"] > 0 for item in group.outcomes] + [False] for group in past], axis=0) \
            if past else np.full(len(IDS), np.nan)
        vectors.append([[*data.features[anchor], *context, averages[i], activity[i], *indicator]
                        for i, indicator in enumerate(np.eye(len(IDS)))])
    return np.asarray(vectors)


def regressors():
    from xgboost import XGBRegressor
    return {
        "XGBRegressor": (XGBRegressor, [{"max_depth": 2}, {"max_depth": 3}],
                         {"learning_rate": .06, "n_estimators": 60, "min_child_weight": 5, "tree_method": "hist"}),
        "Random Forest Regressor": (RandomForestRegressor, [{"max_depth": 4}, {"max_depth": 6}],
                                    {"n_estimators": 64, "min_samples_leaf": 12})
    }


def fit(factory, defaults, option, x, y):
    model = factory(**defaults, **option, random_state=SEED, n_jobs=1)
    return make_pipeline(SimpleImputer(strategy="median", keep_empty_features=True), model).fit(x.reshape(-1, len(FEATURES)), y.ravel())


def predict(model, x):
    y = model.predict(x.reshape(-1, len(FEATURES))).reshape(-1, len(IDS))
    y[:, -1] = 0
    return y


def top_hit(actual, scores, k):
    ideal = np.isclose(actual, np.max(actual), atol=1e-6, rtol=0)
    cutoff = np.sort(scores)[-k]
    tied = np.isclose(scores, cutoff, atol=1e-6, rtol=0)
    higher = (scores > cutoff) & ~tied
    if np.any(ideal & higher):
        return 1.0
    pool, wins, slots = int(tied.sum()), int((tied & ideal).sum()), k - int(higher.sum())
    return 1 - comb(pool - wins, slots) / comb(pool, slots)


def portfolio(changes):
    wealth = np.cumprod(1 + np.asarray(changes) / 100)
    sequence = np.r_[1, wealth]
    deviation = np.std(changes, ddof=1) if len(changes) > 1 else 0
    return {"netReturn": float(100 * (sequence[-1] - 1)),
            "maxDrawdown": float(100 * np.max(1 - sequence / np.maximum.accumulate(sequence))),
            "sharpe": float(np.mean(changes) / deviation * np.sqrt(252 / HORIZON)) if deviation else None,
            "windows": len(changes)}


def evaluate(groups, expected, picks=None):
    actual = np.asarray([group.target for group in groups])
    correlations = []
    for truth, predicted in zip(actual, expected):
        if np.ptp(truth) > 1e-6 and np.ptp(predicted) > 1e-6:
            correlations.append(np.corrcoef(rankdata(truth), rankdata(predicted))[0, 1])
    selected = independent(groups)
    # In an exact prediction tie, prefer cash, then catalog order.
    if picks is None:
        picks = [next((i for i in [-1, *range(len(STRATEGIES))] if abs(row[i] - max(row)) <= 1e-6), -1)
                 for row in expected]
    return {"mae": float(mean_absolute_error(actual, expected)), "rmse": float(np.sqrt(mean_squared_error(actual, expected))),
            "spearman": float(np.mean(correlations)) if correlations else None, "rankableDates": len(correlations),
            "top1": float(np.mean([top_hit(a, p, 1) for a, p in zip(actual, expected)])),
            "top3": float(np.mean([top_hit(a, p, 3) for a, p in zip(actual, expected)])),
            "portfolio": portfolio([actual[index, picks[index]] for index in selected])}


def reference(train, states, targets, target_states):
    pooled = np.mean([group.target for group in train], axis=0)
    simple = np.tile(pooled, (len(targets), 1))
    conditional = []
    for regime in target_states:
        subset = [group.target for group, state in zip(train, states) if state == regime and state is not None]
        conditional.append(np.mean(subset, axis=0) if len(subset) >= 8 else pooled)
    dates = independent(targets)
    fixed = {"top1": float(np.mean([np.isclose(group.target[0], max(group.target), atol=1e-6, rtol=0)
                                 for group in targets])),
             "portfolio": portfolio([targets[index].target[0] for index in dates])}
    return {"historicalAverage": evaluate(targets, simple), "regimeAverage": evaluate(targets, np.asarray(conditional)),
            "fixedSma": fixed,
            "cash": portfolio([0 for index in dates]),
            "buyHold": portfolio([targets[index].buy_hold for index in dates])}


def evidence(measure, baseline):
    return (measure["portfolio"]["windows"] >= 8 and measure["spearman"] is not None and measure["spearman"] >= .05
            and all(measure["mae"] <= .98 * baseline[key]["mae"] for key in ("historicalAverage", "regimeAverage"))
            and measure["top1"] >= max(baseline[key]["top1"] for key in ("historicalAverage", "regimeAverage", "fixedSma"))
            and measure["portfolio"]["netReturn"] >= .5 + max(
                baseline[key]["portfolio"]["netReturn"] for key in ("historicalAverage", "regimeAverage", "fixedSma")
            ) and measure["portfolio"]["netReturn"] >= .5 + max(baseline[key]["netReturn"] for key in ("cash", "buyHold")))


def train(payload, progress=lambda stage: None):
    progress("BUILDING_CAUSAL_CONTEXT")
    data = market(payload)
    groups = label_groups(payload, data)
    parts = split_groups(groups)
    summary = {"symbol": data.symbol, "years": data.years, "horizon": HORIZON,
               "dates": len(groups), "partitionCounts": list(map(len, parts)),
               "trainingCutoff": data.dates[groups[-1].anchor + HORIZON].isoformat() if groups else None}
    if any(len(part) < minimum for part, minimum in zip(parts, (35, 12, 12))):
        raise InsufficientData("Too few complete chronological strategy groups after purging.", summary)
    picked = [group for part in parts for group in part]
    regimes = dict(zip([row.anchor for row in picked], past_contexts(data, [row.anchor for row in picked])))
    matrices = [inputs(data, groups, [r.anchor for r in part], [regimes[r.anchor] for r in part]) for part in parts]
    train_rows, validation_rows, test_rows = parts
    x_train, x_validation, x_test = matrices
    y_train = np.asarray([group.target for group in train_rows])
    folds = []
    for split in (len(train_rows) // 2, len(train_rows) * 3 // 4):
        grow = [i for i in range(split) if train_rows[i].anchor + HORIZON < train_rows[split].anchor]
        forward = list(range(split, min(len(train_rows), split + len(train_rows) // 5)))
        if len(grow) >= 15 and len(forward) >= 5:
            folds.append((grow, forward))
    try:
        factories = regressors()
    except Exception as error:
        if isinstance(error, (ImportError, OSError)) or type(error).__name__ == "XGBoostError":
            raise DataError("Install the optional XGBoost/OpenMP runtime to train strategy models.") from error
        raise
    scores = {}
    with threadpool_limits(limits=1):
        for name, (factory, options, defaults) in factories.items():
            progress(name)
            alternatives = [(option, [mean_absolute_error(y_train[forward], predict(
                fit(factory, defaults, option, x_train[grow], y_train[grow]), x_train[forward]))
                for grow, forward in folds]) for option in options]
            parameters, fold_scores = min(alternatives, key=lambda item: np.mean(item[1]) if item[1] else np.inf)
            trained = fit(factory, defaults, parameters, x_train, y_train)
            scores[name] = (trained, evaluate(validation_rows, predict(trained, x_validation)), fold_scores, parameters)
        primary, validation, _, _ = scores["XGBRegressor"]
        progress("EVALUATING_HOLDOUT")
        test = evaluate(test_rows, predict(primary, x_test))
    base_validation = reference(train_rows, [regimes[row.anchor] for row in train_rows],
                                validation_rows, [regimes[row.anchor] for row in validation_rows])
    base_test = reference(train_rows, [regimes[row.anchor] for row in train_rows], test_rows, [regimes[row.anchor] for row in test_rows])
    approved = evidence(validation, base_validation) and evidence(test, base_test) and validation["mae"] <= scores["Random Forest Regressor"][1]["mae"]
    return TrainingResult(
        {"algorithm": "XGBRegressor", "dataset": summary, "datasetFingerprint": payload.get("fingerprint"),
         "validationStatus": "APPROVED" if approved else "HISTORICAL_ONLY", "validation": validation, "test": test,
         "baselines": {"validation": base_validation, "test": base_test},
         "candidates": {name: {"validation": entry[1], "walkForwardMae": entry[2], "parameters": entry[3]} for name, entry in scores.items()}},
        {"model": primary, "features": FEATURES}
    )


def ranking(payload, registry, owner):
    data = market(payload)
    groups = label_groups(payload, data)
    anchor = len(data.dates) - 1
    complete = [group for group in groups if group.anchor + HORIZON < anchor]
    selected = [complete[i] for i in independent(complete)]
    regime = next(past_contexts(data, [anchor]), None)
    neighbours, _, _ = matches(data, anchor)
    result = {"status": "INSUFFICIENT_DATA", "symbol": data.symbol, "asOf": data.dates[-1].isoformat(),
              "eligible": len(complete), "independent": len(selected), "regime": regime,
              "patternMatches": len(neighbours), "rankings": [], "regimeEvidence": regime_strategy_evidence(data, groups)}
    if len(selected) < 8:
        return result
    predictions, contributions, report = None, None, None
    for item in registry.list(owner):
        if (item["symbol"], item["years"]) != (data.symbol, data.years):
            continue
        try:
            report = registry.public(registry.report(owner, item["modelVersion"]))
            cutoff = report["dataset"]["trainingCutoff"]
            age = (data.dates[-1] - date.fromisoformat(cutoff)).days
            if report["validationStatus"] == "APPROVED" and 0 < age <= 90 and np.isfinite(data.features[-1, :-1]).all():
                _, artifact = registry.load(owner, item["modelVersion"])
                values = inputs(data, groups, [anchor], [regime])
                predictions = predict(artifact["model"], values)[0]
                from xgboost import DMatrix
                pipeline = artifact["model"]
                transformed = pipeline[0].transform(values[0])
                contributions = pipeline[-1].get_booster().predict(DMatrix(transformed), pred_contribs=True)[:, :-1]
            break
        except (ValueError, ArtifactError):
            break
    matched = [group for group, state in zip(selected, past_contexts(data, [group.anchor for group in selected]))
               if regime is not None and state == regime]
    comparison = matched if len(matched) >= 8 else selected
    result["historicalContext"] = "REGIME_MATCHED" if comparison is matched else "ALL_INDEPENDENT_WINDOWS"
    result["contextWindows"] = len(comparison)
    rankings = []
    for i, key in enumerate(IDS):
        values = [group.outcomes[i] for group in selected] if key != "cash" else []
        history = [row["net"] for row in values] or [0.0] * len(selected)
        trades = sum(row["trades"] for row in values)
        loss = sum(row["grossLoss"] for row in values)
        stats = portfolio(history)
        count = 0
        if key != "cash":
            count = sum(group.outcomes[i]["trades"] > 0 for group in complete)
        context_return = float(np.mean([group.outcomes[i]["net"] for group in comparison])) if key != "cash" else 0.0
        drivers = [] if contributions is None or key == "cash" else [
            {"feature": FEATURES[index], "contribution": float(contributions[i, index])}
            for index in np.argsort(-np.abs(contributions[i]))[:3]
        ]
        rankings.append({"strategyId": key, "meanReturn": context_return, "eligible": len(complete),
                         "active": count, "historicalNet": stats["netReturn"],
                         "winRate": sum(row["wins"] for row in values) / trades if trades else None,
                         "profitFactor": sum(row["grossProfit"] for row in values) / loss if loss else None,
                         "drawdown": max(stats["maxDrawdown"], max((row["drawdown"] for row in values), default=0)),
                         "predictedNet": float(predictions[i]) if predictions is not None else None, "drivers": drivers})
    score_key = "predictedNet" if predictions is not None else "meanReturn"
    rankings.sort(key=lambda row: (-row[score_key], row["strategyId"] != "cash", row["strategyId"]))
    for row in rankings:
        rank = sum(other[score_key] > row[score_key] + 1e-6 for other in rankings)
        tied = all(abs(other[score_key] - row[score_key]) <= 1e-6 for other in rankings)
        row.update(rank=rank + 1, suitability=50 if tied else 100 * (1 - rank / (len(rankings) - 1)))
    return {**result, "status": "PREDICTIVE" if predictions is not None else "HISTORICAL_ONLY", "rankings": rankings,
            "evaluation": report, "cashLeads": rankings[0]["strategyId"] == "cash"}
