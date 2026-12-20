"""Owner-scoped training job journal for the single-worker ML service."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import tempfile

from .registry import ArtifactError, OWNER

JOB_ID = re.compile(r"[a-f0-9]{32}")


class JobJournal:
    def __init__(self, root):
        self.root = Path(root).resolve()

    def directory(self, owner):
        if not OWNER.fullmatch(owner):
            raise ArtifactError("Invalid training job owner.")
        return self.root / owner / "jobs"

    def write(self, owner, state):
        directory = self.directory(owner)
        self.root.mkdir(exist_ok=True, parents=True, mode=0o700)
        directory.parent.mkdir(exist_ok=True, mode=0o700)
        directory.mkdir(exist_ok=True, mode=0o700)
        job_id = state["jobId"]
        if not JOB_ID.fullmatch(job_id):
            raise ArtifactError("Invalid training job identifier.")
        with tempfile.NamedTemporaryFile(dir=directory, mode="w", encoding="utf-8", delete=False) as handle:
            temporary = Path(handle.name)
            try:
                json.dump(state, handle, allow_nan=False)
                handle.flush()
                os.fsync(handle.fileno())
                os.replace(temporary, directory / f"{job_id}.json")
            finally:
                temporary.unlink(missing_ok=True)
        paths = sorted(directory.glob("*.json"), key=lambda item: item.stat().st_mtime_ns, reverse=True)
        for expired in paths[100:]:
            expired.unlink(missing_ok=True)

    def read(self, owner, job_id):
        if not JOB_ID.fullmatch(job_id):
            return None
        try:
            state = json.loads((self.directory(owner) / f"{job_id}.json").read_text(encoding="utf-8"))
            return state if isinstance(state, dict) and state.get("jobId") == job_id else None
        except (OSError, ValueError):
            return None

    def recent(self, owner):
        rows = [self.read(owner, file.stem) for file in self.directory(owner).glob("*.json")]
        return sorted((row for row in rows if row and isinstance(row.get("startedAt"), str)),
                      key=lambda row: row["startedAt"], reverse=True)

    @staticmethod
    def interrupted(state):
        return {**state, "status": "INTERRUPTED", "finishedAt": datetime.now(timezone.utc).isoformat(),
                "message": "Training was interrupted by a service restart. Submit the dataset again to retry."}
