"""Authenticated FastAPI routes for daily direction models and jobs."""

from datetime import date

import numpy as np
from fastapi import Depends

from ..registry import ArtifactError
from ..training import scores
from .data import fingerprint, observations, settings, validate


def scoped(registry, owner, symbol, years, horizon):
    return [entry for entry in registry.list(owner)
            if (entry["symbol"], entry["years"], entry["horizon"]) == (symbol, years, horizon)]


def analyze(registry, owner, payload):
    symbol, years, horizon = settings(payload)
    rows, dates, breaks = validate(payload)
    latest = dates[-1].isoformat() if dates else None
    result = {"symbol": symbol, "years": years, "horizon": horizon, "observationDate": latest,
              "upProbability": None, "downProbability": None}
    selected = payload.get("version")
    if not selected:
        available = scoped(registry, owner, symbol, years, horizon)
        if not available:
            return {**result, "status": "NOT_TRAINED"}
        selected = available[0]["modelVersion"]
    try:
        report, artifact = registry.load(owner, selected)
    except ArtifactError:
        return {**result, "status": "MODEL_UNAVAILABLE"}
    dataset = report["dataset"]
    if (dataset["symbol"], dataset["years"], dataset["horizon"]) != (symbol, years, horizon):
        return {**result, "status": "MODEL_UNAVAILABLE"}
    result.update(modelVersion=selected, algorithm=report["algorithm"], trainingCutoff=dataset["trainingCutoff"])
    cutoff = date.fromisoformat(dataset["trainingCutoff"])
    if not dates or dates[-1] <= cutoff or (dates[-1] - cutoff).days > 90:
        return {**result, "status": "STALE_MODEL"}
    features = observations(rows, dates, breaks)
    if not features or features[-1][0] != len(rows) - 1:
        return {**result, "status": "INSUFFICIENT_DATA"}
    if report["validationStatus"] != "APPROVED":
        return {**result, "status": "INSUFFICIENT_PREDICTIVE_EVIDENCE"}
    up = float(scores(artifact["model"], np.asarray([features[-1][1].values]))[0])
    return {**result, "status": "APPROVED", "upProbability": up, "downProbability": 1 - up}


def attach_direction(app, owner, failure, registry, jobs):
    @app.get("/direction/models")
    def model_list(user=Depends(owner)):
        return {"models": registry.list(user)}

    @app.get("/direction/models/{version}")
    def model_detail(version: str, user=Depends(owner)):
        try:
            return {"model": registry.public(registry.report(user, version))}
        except ArtifactError:
            raise failure(404, "MODEL_NOT_FOUND", "Direction model was not found.") from None

    @app.get("/direction/jobs")
    def job_list(user=Depends(owner)):
        return {"jobs": [jobs.status(user, row["jobId"]) for row in jobs.journal.recent(user)[:20]]}

    @app.post("/direction/train", status_code=202)
    def start(payload: dict, user=Depends(owner)):
        symbol, years, horizon = settings(payload)
        rows, _, _ = validate(payload)
        if payload.get("force") is not True and len(rows) > 1:
            signature = fingerprint(payload)
            for entry in scoped(registry, user, symbol, years, horizon):
                try:
                    report, _ = registry.load(user, entry["modelVersion"])
                    if report["datasetFingerprint"] == signature:
                        return {"status": "REUSED", **entry}
                except ArtifactError:
                    continue
        return jobs.start(user, payload, {"symbol": symbol, "years": years, "horizon": horizon})

    @app.post("/direction/analyze")
    def infer(payload: dict, user=Depends(owner)):
        return analyze(registry, user, payload)
