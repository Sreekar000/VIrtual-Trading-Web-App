from .dataset import DataError, SCHEMA, calendar, obj, profile_key, validate_decision, validate_profile
from .features import OutcomeHistory, vector
from .registry import ArtifactError
from .training import scores

LIMITATIONS = [
    "Historical closes, strategy decisions and simulated trade outcomes are used.",
    "Provider price vintage is unverified and historical fundamentals are excluded.",
    "Probabilities are conditional on the recorded execution policy and an eligible entry signal.",
    "Feature importance measures predictive association."
]


def analyze(registry, owner, request):
    obj(request, {"featureSchema", "profile", "decision"})
    if request["featureSchema"] != SCHEMA:
        raise DataError("The requested feature schema is unsupported.")
    profile = validate_profile(request["profile"])
    decision = request["decision"]
    at = validate_decision(decision)
    key = profile_key(profile)
    base = {"symbol": profile["symbol"], "strategyId": profile["strategyId"],
            "featureSchema": SCHEMA, "dataTimestamp": at.isoformat(), "signal": decision["signal"],
            "positiveOutcomeProbability": None, "historicalSampleSize": 0, "limitations": LIMITATIONS}
    models = registry.list(owner)
    if not models:
        if registry.has_versions(owner):
            return {**base, "analysisStatus": "MODEL_UNAVAILABLE", "dataStatus": "ARTIFACT_UNAVAILABLE"}
        return {**base, "analysisStatus": "MODEL_NOT_TRAINED", "dataStatus": "NO_MODEL"}
    candidate = None
    try:
        # Activation is conditional on the completed holdout gate and exact profile support.
        for metadata in models:
            report = registry.report(owner, metadata["modelVersion"])
            if key in report["profiles"]:
                if candidate is None:
                    candidate = report
                if report["validationStatus"] == "PASSED_HOLDOUT_GATE":
                    candidate = report
                    break
        if candidate is None:
            return {**base, "analysisStatus": "INSUFFICIENT_DATA", "dataStatus": "UNSEEN_PROFILE"}
        historical = candidate["historical"]["byProfile"][key]
        base.update({
            "modelVersion": candidate["modelVersion"], "algorithm": candidate["algorithm"],
            "validationStatus": candidate["validationStatus"], "historicalSampleSize": historical["completedTrades"],
            "historical": historical, "featureImportance": candidate["featureImportance"],
            "historicalThrough": candidate["dataset"]["lastOutcome"],
            "recommendation": candidate["recommendations"].get(key), "profileId": key
        })
        if candidate["validationStatus"] != "PASSED_HOLDOUT_GATE":
            return {**base, "analysisStatus": "MODEL_NOT_VALIDATED", "dataStatus": "RESEARCH_ONLY"}
        if historical["completedTrades"] < 15:
            return {**base, "analysisStatus": "INSUFFICIENT_DATA", "dataStatus": "LOW_PROFILE_SUPPORT"}
        if at <= calendar(candidate["dataset"]["lastOutcome"]):
            return {**base, "analysisStatus": "INSUFFICIENT_DATA", "dataStatus": "MODEL_CONTAINS_LATER_OUTCOMES"}
        if decision["signal"] != "BUY":
            return {**base, "analysisStatus": "NO_ENTRY_SIGNAL", "dataStatus": "NO_ENTRY_SIGNAL"}
        if any(decision["technical"][field] is None for field in ("RSI", "SMA", "DAILY_CHANGE")):
            return {**base, "analysisStatus": "INSUFFICIENT_DATA", "dataStatus": "MISSING_TECHNICAL_FEATURES"}
        _, artifact = registry.load(owner, candidate["modelVersion"])
        values = vector(profile, key, decision, at, OutcomeHistory(artifact["history"]))
        probability = float(scores(artifact["model"], values.reshape(1, -1))[0])
        return {**base, "analysisStatus": "AVAILABLE", "dataStatus": "SUFFICIENT",
                "positiveOutcomeProbability": probability}
    except (ArtifactError, KeyError, TypeError, ValueError):
        return {**base, "analysisStatus": "MODEL_UNAVAILABLE", "dataStatus": "ARTIFACT_UNAVAILABLE"}
