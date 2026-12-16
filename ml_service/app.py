from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from threading import BoundedSemaphore, Lock
import hmac
import logging
import os
import re
import time
import uuid

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .dataset import DataError, InsufficientData, prepare, split_samples
from .inference import analyze
from .jobs import JobJournal
from .registry import ArtifactError, OWNER, Registry
from .training import train
from .direction.api import attach_direction
from .direction.training import train as train_direction
from .direction.data import FEATURES as DIRECTION_FEATURES, SCHEMA as DIRECTION_SCHEMA
from .unified.api import attach_unified
from .unified.ranking import FEATURES as RANK_FEATURES, SCHEMA as RANK_SCHEMA, train as train_ranking

logger = logging.getLogger("stock_ml")


def failure(status, code, message):
    return HTTPException(status, detail={"code": code, "message": message})


class Jobs:
    def __init__(self, registry, gate=None, training=None):
        self.registry = registry
        self.lock = Lock()
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="stock-ml")
        self.jobs = {}
        self.journal = JobJournal(registry.root)
        self.running = False
        self.gate = gate or BoundedSemaphore()
        self.training = training or (lambda payload, _progress: train(payload))

    def start(self, owner, payload, context=None):
        with self.lock:
            now = time.time()
            previous = []
            for row in self.journal.recent(owner):
                try:
                    started_at = datetime.fromisoformat(row["startedAt"]).timestamp()
                except (ValueError, OverflowError, OSError):
                    continue
                if now - started_at < 3600:
                    previous.append(started_at)
            if len(previous) >= 4 or (previous and now - max(previous) < 60):
                raise failure(429, "TRAINING_RATE_LIMIT", "Training is limited to four runs per hour, at least a minute apart.")
            if self.running or not self.gate.acquire(blocking=False):
                raise failure(503, "TRAINING_BUSY", "A training job is already running.")
            if len(self.jobs) >= 100:
                del self.jobs[next(iter(self.jobs))]
            job_id = uuid.uuid4().hex
            state = {"jobId": job_id, "status": "RUNNING", "startedAt": datetime.now(timezone.utc).isoformat()}
            if context:
                state.update(context, stage="QUEUED")
            try:
                self.journal.write(owner, state)
            except OSError:
                self.gate.release()
                raise failure(503, "ML_STORAGE_UNAVAILABLE", "Training storage is unavailable.") from None
            self.jobs[job_id] = (owner, state)
            self.running = True
            self.worker.submit(self._run, owner, job_id, payload)
            return dict(state)

    def _run(self, owner, job_id, payload):
        def progress(stage):
            with self.lock:
                self.jobs[job_id][1]["stage"] = stage

        try:
            result = self.registry.publish(owner, self.training(payload, progress), job_id=job_id)
            state = {"status": "COMPLETED", "modelVersion": result["modelVersion"],
                     "validationStatus": result["validationStatus"], "dataset": result["dataset"]}
        except InsufficientData as error:
            state = {"status": "INSUFFICIENT_DATA", "message": str(error), "dataset": error.summary}
        except DataError as error:
            state = {"status": "INVALID_DATASET", "message": str(error)}
        except Exception as error:
            logger.error("training_failed job=%s type=%s", job_id, type(error).__name__)
            state = {"status": "FAILED", "message": "Training could not complete. Check the ML service runtime."}
        with self.lock:
            record = self.jobs[job_id][1]
            record.update(state, finishedAt=datetime.now(timezone.utc).isoformat())
            try:
                self.journal.write(owner, record)
            except OSError as error:
                logger.error("training_status_write_failed job=%s type=%s", job_id, type(error).__name__)
            finally:
                self.running = False
                self.gate.release()

    def status(self, owner, job_id):
        with self.lock:
            job = self.jobs.get(job_id)
            if job and job[0] == owner:
                return dict(job[1])
            stored = self.journal.read(owner, job_id)
            if not stored:
                raise failure(404, "TRAINING_JOB_NOT_FOUND", "Training job was not found.")
            if stored["status"] == "RUNNING":
                published = self.registry.find_job(owner, job_id)
                if published:
                    return {**stored, "status": "COMPLETED", "finishedAt": published["trainedAt"],
                            "modelVersion": published["modelVersion"], "validationStatus": published["validationStatus"],
                            "dataset": published["dataset"]}
                return self.journal.interrupted(stored)
            return stored

    def latest(self, owner):
        with self.lock:
            jobs = self.journal.recent(owner)
        return self.status(owner, jobs[0]["jobId"]) if jobs else None


def create_app(token=None, artifact_dir=None):
    token = os.environ.get("ML_SERVICE_TOKEN", "") if token is None else token
    root = artifact_dir or os.environ.get("ML_ARTIFACT_DIR") or Path(__file__).with_name("artifacts")
    registry = Registry(root)
    gate = BoundedSemaphore()
    jobs = Jobs(registry, gate)
    direction = Registry(Path(root) / "direction", schema=DIRECTION_SCHEMA, features=DIRECTION_FEATURES, prefix="d1")
    direction_jobs = Jobs(direction, gate, train_direction)
    ranking = Registry(Path(root) / "strategy-ranking", schema=RANK_SCHEMA, features=RANK_FEATURES,
                       prefix="s1", prediction_method="predict")
    ranking_jobs = Jobs(ranking, gate, train_ranking)
    app = FastAPI(title="Stock strategy outcome analysis", docs_url=None, redoc_url=None, openapi_url=None)

    def owner(authorization: str = Header(default=""), x_ml_owner: str = Header(default="")):
        if not token or not hmac.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
            raise failure(401, "ML_SERVICE_AUTH", "ML service authentication failed.")
        if not OWNER.fullmatch(x_ml_owner):
            raise failure(400, "ML_OWNER_REQUIRED", "An authenticated application owner is required.")
        return x_ml_owner

    @app.middleware("http")
    async def size_guard(request, call_next):
        if request.method == "POST":
            length = request.headers.get("content-length", "")
            if not re.fullmatch("[0-9]{1,8}", length) or int(length) > 12_000_000:
                return JSONResponse({"detail": {"code": "ML_REQUEST_SIZE", "message": "The ML payload exceeds the request limit."}}, 413)
        return await call_next(request)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request, _error):
        return JSONResponse({"detail": {"code": "INVALID_ML_INPUT", "message": "Supply a valid ML request object."}}, 422)

    @app.exception_handler(DataError)
    async def invalid_dataset(_request, error):
        return JSONResponse({"detail": {"code": "INVALID_DATASET", "message": str(error)}}, 422)

    @app.get("/health")
    def health():
        return {"status": "OK" if token else "UNCONFIGURED"}

    @app.get("/models")
    def models(user=Depends(owner)):
        reports = registry.list(user)
        return {"models": reports, "registryStatus": "UNAVAILABLE" if not reports and registry.has_versions(user) else "AVAILABLE"}

    @app.get("/models/{version}")
    def model(version: str, user=Depends(owner)):
        try:
            return {"model": registry.public(registry.report(user, version))}
        except ArtifactError:
            raise failure(404, "MODEL_NOT_FOUND", "Model was not found.") from None

    @app.post("/dataset/validate")
    def dataset(payload: dict, _user=Depends(owner)):
        samples, summary = prepare(payload)
        try:
            _, report = split_samples(samples, summary)
            return {"status": "READY", "dataset": report}
        except InsufficientData as error:
            return {"status": "INSUFFICIENT_DATA", "message": str(error), "dataset": error.summary}

    @app.post("/training/run", status_code=202)
    def start(payload: dict, user=Depends(owner)):
        return jobs.start(user, payload)

    @app.get("/training/latest")
    def latest(user=Depends(owner)):
        return {"job": jobs.latest(user)}

    @app.get("/training/status/{job_id}")
    def status(job_id: str, user=Depends(owner)):
        return jobs.status(user, job_id)

    @app.post("/analysis/evaluate")
    def inference(payload: dict, user=Depends(owner)):
        return analyze(registry, user, payload)

    attach_direction(app, owner, failure, direction, direction_jobs)
    attach_unified(app, owner, failure, ranking, ranking_jobs)
    return app


app = create_app()
