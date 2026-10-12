import httpx


def validate_omm_payload(records):
    if not isinstance(records, list) or not records or len(records) > 20000 or any(not isinstance(row, dict) for row in records):
        raise ValueError("Expected 1-20000 normalized OMM records")
    return records


class CelesTrakProvider:
    def fetch(self, source):
        response = httpx.get("https://celestrak.org/NORAD/elements/gp.php",
                             params={"GROUP": source.group, "FORMAT": "json"},
                             headers={"User-Agent": "OrbitalCommandCenter/0.1 (cached GP client)"},
                             timeout=12, follow_redirects=True)
        response.raise_for_status()
        if len(response.content) > 10_000_000:
            raise ValueError("Upstream catalog exceeds size limit")
        return validate_omm_payload(response.json())


# Adapters return normalized OMM records; propagation stays provider-independent.
PROVIDERS = {"celestrak": CelesTrakProvider()}
