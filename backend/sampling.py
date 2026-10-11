from datetime import timedelta

import numpy as np
from skyfield.framelib import itrs

from backend.visibility import checked_state

SELECTED_ERROR_KM = 0.1
CATALOG_ERROR_KM = 1.0
MAX_SAMPLES = 1025
MIN_INTERVAL_SECONDS = 0.25


def adaptive_samples(satellite, ts, beginning, horizon_seconds, error_km, time_cache):
    offsets = np.linspace(0, horizon_seconds, int(np.ceil(horizon_seconds / 60)) + 1)
    positions = {}

    def evaluate(seconds):
        missing = tuple(sorted(set(float(value) for value in seconds) - positions.keys()))
        if not missing:
            return
        if missing not in time_cache:
            time_cache[missing] = ts.from_datetimes([beginning + timedelta(seconds=value) for value in missing])
        state = checked_state(satellite, time_cache[missing])
        xyz = state.frame_xyz(itrs).km.T
        if not np.isfinite(xyz).all():
            raise ValueError("Non-finite propagated position")
        positions.update(zip(missing, xyz))

    while True:
        fractions = np.array([0.25, 0.5, 0.75])
        probes = offsets[:-1, None] + np.diff(offsets)[:, None] * fractions
        evaluate(np.r_[offsets, probes.ravel()])
        first = np.array([positions[value] for value in offsets[:-1]])
        last = np.array([positions[value] for value in offsets[1:]])
        predicted = first[:, None, :] + (last - first)[:, None, :] * fractions[None, :, None]
        actual = np.array([positions[value] for value in probes.ravel()]).reshape(predicted.shape)
        errors = np.linalg.norm(actual - predicted, axis=2).max(axis=1)
        # Leave room between the validation probes for the displayed error budget.
        refine = errors > error_km * 0.8
        if not refine.any():
            return {"offsets_seconds": offsets.tolist(),
                    "ecef_km": [positions[value].tolist() for value in offsets],
                    "error_budget_km": error_km,
                    "sampled_max_error_km": float(errors.max()),
                    "minimum_interval_seconds": float(np.diff(offsets).min()),
                    "maximum_interval_seconds": float(np.diff(offsets).max())}
        if np.any(np.diff(offsets)[refine] <= MIN_INTERVAL_SECONDS) or len(offsets) + int(refine.sum()) > MAX_SAMPLES:
            raise ValueError("Interpolation error budget cannot be met within sampling limits")
        offsets = np.sort(np.r_[offsets, probes[refine, 1]])
