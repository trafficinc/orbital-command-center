from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

pytest.importorskip("openai", reason="Optional assistant dependencies are not installed")

from backend import agent
from backend.orbits import OrbitCatalog


def test_tool_result_is_forwarded_and_returned(monkeypatch):
    calls = []

    def create(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return SimpleNamespace(output=[SimpleNamespace(
                type="function_call", name="get_satellite_position", call_id="call_1",
                arguments='{"satellite_id":"25544","timestamp":"2014-01-23T12:00:00Z"}')])
        assert kwargs["input"][-1]["type"] == "function_call_output"
        assert kwargs["input"][-1]["call_id"] == "call_1"
        return SimpleNamespace(output=[], output_text="Computed position.")

    monkeypatch.setattr(agent, "OpenAI", lambda **kwargs:
                        SimpleNamespace(responses=SimpleNamespace(create=create)))
    catalog = OrbitCatalog(Path(__file__).parents[1] / "data" / "demo.tle")
    result = agent.answer("Where is ISS?", catalog, "test-model",
                          datetime(2014, 1, 23, tzinfo=timezone.utc))
    assert result["text"] == "Computed position."
    assert result["tool_results"][0]["result"]["satellite_id"] == "25544"
