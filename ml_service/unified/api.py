from fastapi import Depends
from threadpoolctl import threadpool_limits

from ..dataset import DataError
from ..registry import ArtifactError
from .data import market
from .patterns import pattern_report
from .ranking import ranking
from .regimes import regime_report


def attach_unified(app, owner, failure, registry, jobs):
    @app.post("/unified/patterns")
    def patterns(payload: dict, _user=Depends(owner)):
        return pattern_report(market(payload))

    @app.post("/unified/regimes")
    def regimes(payload: dict, _user=Depends(owner)):
        with threadpool_limits(limits=1):
            return regime_report(market(payload))

    @app.post("/unified/rank")
    def current_ranking(payload: dict, user=Depends(owner)):
        with threadpool_limits(limits=1):
            return ranking(payload, registry, user)

    @app.get("/unified/jobs")
    def recent(user=Depends(owner)):
        return {"jobs": [jobs.status(user, row["jobId"]) for row in jobs.journal.recent(user)[:15]]}

    @app.post("/unified/train", status_code=202)
    def train(payload: dict, user=Depends(owner)):
        symbol, years, fingerprint = (payload.get(key) for key in ("symbol", "years", "fingerprint"))
        if not isinstance(symbol, str) or years not in (5, 10) or not isinstance(fingerprint, str) or len(fingerprint) != 64:
            raise DataError("A validated strategy dataset is required.")
        if payload.get("force") is not True:
            for entry in registry.list(user):
                if entry["symbol"] != symbol or entry["years"] != years:
                    continue
                try:
                    report, _ = registry.load(user, entry["modelVersion"])
                    if report["datasetFingerprint"] == fingerprint:
                        return {"status": "REUSED", **entry}
                except ArtifactError:
                    continue
        return jobs.start(user, payload, {"symbol": symbol, "years": years, "horizon": 21})
