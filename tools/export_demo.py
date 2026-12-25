"""Copy the labelled metric into the web demo and record what Python makes of it.

    python tools/export_demo.py

Writes docs/data/server-requests.csv (the same file as data/server-requests.csv) and
tests/web/expected.json, which the browser's scores are compared with.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from anomaly import read_csv
from anomaly.detectors import RobustZScore, ZScore, default_detectors
from anomaly.evaluate import evaluate

ROOT = Path(__file__).resolve().parents[1]
QUANTILES = (0.98, 0.95, 0.9, 0.85, 0.8)


def round_all(values: list[float]) -> list[float]:
    return [round(v, 6) for v in values]


def main() -> None:
    source = ROOT / "data" / "server-requests.csv"
    target = ROOT / "docs" / "data" / source.name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)

    metric = read_csv(source)
    train, test = metric.split(0.5)
    expected: dict = {"scores": {}, "results": {}}
    for period in (24, 168):
        for detector in default_detectors(24) if period == 24 else default_detectors(168)[5:6]:
            key = detector.name if period == 24 else f"{detector.name} {period}"
            expected["results"][key] = [
                [q, r.threshold, r.alerts, r.strict.precision, r.strict.recall, r.strict.f1, r.adjusted.f1, r.pr_auc]
                for q in QUANTILES
                for r in [evaluate(detector, train, test, quantile=q)]
            ]
            expected["scores"][key] = round_all(detector.fit(train.values).score(test.values)[::29])

    series = [100.0 + (i % 7) for i in range(300)]
    series[100] = 250.0
    masked = []
    for size in (250.0, 500.0, 1000.0, 5000.0):
        series[200] = size
        masked.append([size, ZScore().fit_score(series)[100], RobustZScore().fit_score(series)[100]])
    expected["masking"] = masked

    out = ROOT / "tests" / "web" / "expected.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(expected, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {target.relative_to(ROOT)} and {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
