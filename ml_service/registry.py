"""Trusted artifact registry. There is no upload or client-supplied filesystem path."""
from datetime import datetime, timezone
from hashlib import sha256
from importlib.metadata import PackageNotFoundError, version as package_version
from pathlib import Path
from functools import lru_cache
import json
from io import BytesIO
import re
import shutil
import uuid

import joblib

from .dataset import SCHEMA
from .features import FEATURES

VERSION = re.compile(r"v1-[a-f0-9]{32}")
OWNER = re.compile(r"[1-9][0-9]{0,15}")


class ArtifactError(Exception):
    pass


def runtime(algorithm):
    packages = ["numpy", "scikit-learn", "joblib"]
    if algorithm in {"XGBoost", "XGBRegressor"}:
        packages += ["xgboost"]
    try:
        return {name: package_version(name) for name in packages}
    except PackageNotFoundError as error:
        raise ArtifactError("A model dependency is unavailable.") from error


class Registry:
    def __init__(self, root, *, schema=SCHEMA, features=FEATURES, prefix="v1", prediction_method="predict_proba"):
        self.root = Path(root).resolve()
        self.schema = schema
        self.features = tuple(features)
        self.prefix = prefix
        self.prediction_method = prediction_method

    def _owner(self, owner):
        if not isinstance(owner, str) or not OWNER.fullmatch(owner):
            raise ArtifactError("Invalid model owner.")
        return self.root / owner

    def publish(self, owner, result, job_id=None):
        directory = self._owner(owner)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        directory.mkdir(exist_ok=True, mode=0o700)
        version = f"{self.prefix}-{uuid.uuid4().hex}"
        stage = directory / f".{version}"
        stage.mkdir(mode=0o700)
        try:
            artifact_path = stage / "pipeline.joblib"
            joblib.dump(result.artifact, artifact_path, compress=3)
            artifact_path.chmod(0o600)
            report = {
                **result.report, "modelVersion": version, "featureSchema": self.schema, "featureNames": list(self.features),
                "trainedAt": datetime.now(timezone.utc).isoformat(), "runtime": runtime(result.report["algorithm"]),
                "artifactChecksum": sha256(artifact_path.read_bytes()).hexdigest(), "jobId": job_id
            }
            manifest = stage / "report.json"
            manifest.write_text(json.dumps(report, allow_nan=False), encoding="utf-8")
            manifest.chmod(0o600)
            stage.rename(directory / version)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
        return self.public(report)

    def report(self, owner, version):
        if not isinstance(version, str) or not re.fullmatch(self.prefix + r"-[a-f0-9]{32}", version):
            raise ArtifactError("Model was not found.")
        try:
            value = json.loads((self._owner(owner) / version / "report.json").read_text(encoding="utf-8"))
            if not isinstance(value, dict) or value.get("modelVersion") != version:
                raise ValueError("Invalid model manifest")
            return value
        except (OSError, ValueError) as error:
            raise ArtifactError("Model manifest is unavailable.") from error

    @staticmethod
    def public(report):
        return {key: value for key, value in report.items() if key not in {"artifactChecksum", "runtime"}}

    def has_versions(self, owner):
        return any(self._owner(owner).glob(f"{self.prefix}-*"))

    def list(self, owner):
        reports = []
        for directory in self._owner(owner).glob(f"{self.prefix}-*"):
            try:
                report = self.report(owner, directory.name)
                entry = {key: report[key] for key in (
                    "modelVersion", "algorithm", "trainedAt", "featureSchema", "validationStatus"
                )}
                if self.prefix in {"d1", "s1"}:
                    entry.update({key: report["dataset"][key] for key in ("symbol", "years", "horizon", "trainingCutoff")})
                reports.append(entry)
            except (ArtifactError, KeyError):
                continue
        return sorted(reports, key=lambda report: report["trainedAt"], reverse=True)[:20]

    def find_job(self, owner, job_id):
        for entry in self.list(owner):
            report = self.report(owner, entry["modelVersion"])
            if report.get("jobId") == job_id:
                return report
        return None

    def load(self, owner, version):
        report = self.report(owner, version)
        if (report.get("featureSchema") != self.schema or report.get("featureNames") != list(self.features)
                or report.get("runtime") != runtime(report.get("algorithm"))):
            raise ArtifactError("The saved model schema or runtime is incompatible.")
        path = self._owner(owner) / version / "pipeline.joblib"
        # Include file metadata in the cache key so a replaced artifact is rechecked.
        try:
            stamp = path.stat()
            artifact = self._load(path, report["artifactChecksum"], stamp.st_mtime_ns, stamp.st_size,
                                  self.features, self.prediction_method)
        except (OSError, KeyError) as error:
            raise ArtifactError("The saved model artifact is unavailable.") from error
        return report, artifact

    @staticmethod
    @lru_cache(maxsize=4)
    def _load(path, checksum, modified, size, features, prediction_method):
        try:
            if size > 64 * 1024 * 1024:
                raise ValueError("Artifact too large")
            data = path.read_bytes()
            if sha256(data).hexdigest() != checksum:
                raise ValueError("Checksum mismatch")
            artifact = joblib.load(BytesIO(data))
            if tuple(artifact["features"]) != features or not hasattr(artifact["model"], prediction_method):
                raise ValueError("Incompatible feature schema")
            return artifact
        except Exception as error:
            raise ArtifactError("The saved model artifact is invalid.") from error
