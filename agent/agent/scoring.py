# Copyright 2026 DataRobot, Inc.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Serverless scoring against the deployed well_event classifier.

Scoring goes to the MANAGEMENT endpoint with a bearer token and nothing else.
There is no prediction-server host, no /predApi/v1.0 path and no DataRobot-Key
header on this tenant.
"""

import csv
import io
import time
from typing import Sequence

import requests

from agent.config import Config
from agent.physics import SCORING_WINDOW_ROWS, TelemetryRow

# Only the four features the model consumes. gas_units, flow_out_gpm and
# pit_volume_bbl are in the data and used by the agent and UI, but are NOT model
# inputs.
MODEL_FEATURES: list[str] = [
    "flow_in_gpm",
    "delta_flow_gpm",
    "spp_psi",
    "pit_rate_bbl_per_min",
]

# Time-series scoring picks rows to predict from where the target is BLANK. The
# target column must be present in the payload.
TARGET_COLUMN = "well_event"
SERIES_ID_COLUMN = "series_id"
TIMESTAMP_COLUMN = "timestamp"

POSITIVE_CLASS_LABEL: float = 1.0

_COLD_START_STATUS = 503
_MAX_RETRIES = 6
_RETRY_DELAY_SECONDS = 4.0


class ScoringError(Exception):
    """Raised when scoring cannot produce a probability from the deployment."""


def _build_payload(well: str, window: Sequence[TelemetryRow]) -> str:
    """Build the CSV payload: exactly 25 rows, target blank only on the last.

    History rows carry their known well_event value; the row being scored - the
    newest - is left blank so time-series scoring selects it. Omitting the target
    column entirely returns HTTP 422.
    """
    if len(window) != SCORING_WINDOW_ROWS:
        raise ScoringError(
            f"scoring requires exactly {SCORING_WINDOW_ROWS} rows, got {len(window)}; "
            f"a shorter window is an unscorable request"
        )

    columns = [TIMESTAMP_COLUMN, SERIES_ID_COLUMN, *MODEL_FEATURES, TARGET_COLUMN]
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=columns)
    writer.writeheader()
    last_index = len(window) - 1
    for index, row in enumerate(window):
        record = {
            TIMESTAMP_COLUMN: row[TIMESTAMP_COLUMN],
            SERIES_ID_COLUMN: well,
        }
        for feature in MODEL_FEATURES:
            record[feature] = row[feature]
        record[TARGET_COLUMN] = "" if index == last_index else row[TARGET_COLUMN]
        writer.writerow(record)
    return buffer.getvalue()


def extract_probability(response_json: object) -> float:
    """P(well_event = 1) for the scored row. Passes mypy --strict, no cast."""
    if not isinstance(response_json, dict):
        raise ScoringError(f"unexpected response: {response_json!r}")
    rows = response_json.get("data")
    if not isinstance(rows, list) or not rows:
        raise ScoringError(f"no predictions returned: {response_json!r}")
    row = rows[-1]
    if not isinstance(row, dict):
        raise ScoringError(f"unexpected prediction row: {row!r}")
    values = row.get("predictionValues")
    if not isinstance(values, list):
        raise ScoringError(f"no predictionValues in row: {row!r}")
    for value in values:
        if not isinstance(value, dict):
            continue
        if float(value["label"]) == POSITIVE_CLASS_LABEL:
            return float(value["value"])
    raise ScoringError(f"no positive-class probability in {values!r}")


def _extract_explanations(response_json: object) -> list[dict[str, object]]:
    """Signed prediction explanations for the scored row, plain-language ready.

    Negative strength argues AGAINST a well event. Returns an empty list when the
    deployment did not attach explanations to the response.
    """
    if not isinstance(response_json, dict):
        return []
    rows = response_json.get("data")
    if not isinstance(rows, list) or not rows:
        return []
    row = rows[-1]
    if not isinstance(row, dict):
        return []
    raw = row.get("predictionExplanations")
    if not isinstance(raw, list):
        return []
    explanations: list[dict[str, object]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        explanations.append(
            {
                "feature": item.get("feature"),
                "feature_value": item.get("featureValue"),
                "strength": item.get("strength"),
                "qualitative_strength": item.get("qualitativeStrength"),
            }
        )
    return explanations


def _post(csv_payload: str, with_explanations: bool) -> object:
    """POST the payload to the deployment, retrying past cold-start 503s."""
    config = Config()
    deployment_id = config.deployment_drilling_classifier
    if not deployment_id:
        raise ScoringError(
            "DEPLOYMENT_DRILLING_CLASSIFIER is unset; refusing to compute a verdict "
            "locally. Set it in .env or as a runtime parameter."
        )
    endpoint = config.datarobot_endpoint.rstrip("/")
    api_token = config.datarobot_api_token
    if not api_token:
        raise ScoringError("DATAROBOT_API_TOKEN is unset; cannot score")

    url = f"{endpoint}/deployments/{deployment_id}/predictions"
    headers = {
        "Content-Type": "text/csv; charset=UTF-8",
        "Authorization": f"Bearer {api_token}",
    }
    params: dict[str, str] = {}
    if with_explanations:
        params["maxExplanations"] = "6"

    last_error: str = ""
    for attempt in range(_MAX_RETRIES):
        response = requests.post(
            url,
            headers=headers,
            params=params or None,
            data=csv_payload.encode("utf-8"),
            timeout=60,
        )
        if response.status_code == _COLD_START_STATUS:
            # Idle deployment warming up. Normal, not a failure - retry.
            last_error = f"{response.status_code} {response.text}"
            time.sleep(_RETRY_DELAY_SECONDS)
            continue
        if response.status_code != 200:
            raise ScoringError(
                f"scoring failed with HTTP {response.status_code}: {response.text}"
            )
        parsed: object = response.json()
        return parsed

    raise ScoringError(
        f"deployment did not become ready after {_MAX_RETRIES} attempts: {last_error}"
    )


def score(well: str, window: Sequence[TelemetryRow]) -> float:
    """Return P(well_event = 1) for the newest row in the window."""
    payload = _build_payload(well, window)
    response_json = _post(payload, with_explanations=False)
    return extract_probability(response_json)


def score_with_explanations(
    well: str, window: Sequence[TelemetryRow]
) -> tuple[float, list[dict[str, object]]]:
    """Return the probability and signed prediction explanations for the row."""
    payload = _build_payload(well, window)
    response_json = _post(payload, with_explanations=True)
    probability = extract_probability(response_json)
    explanations = _extract_explanations(response_json)
    return probability, explanations
