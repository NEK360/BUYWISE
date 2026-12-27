#!/usr/bin/env python3
"""Apply BUYWISE currency-provenance compatibility changes to the pinned upstream tree.

The script is intentionally strict: each anchor must occur exactly once, so an
upstream change cannot silently turn this compatibility patch into a no-op or
modify an unintended location.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / ".preview-mcp"


def replace_once(path: str, old: str, new: str) -> None:
    target = ROOT / path
    content = target.read_text(encoding="utf-8")
    count = content.count(old)
    if count != 1:
        raise SystemExit(f"{path}: expected exactly one patch anchor, found {count}")
    target.write_text(content.replace(old, new, 1), encoding="utf-8")


replace_once(
    "packages/compare-connector/src/compare_connector/models_output.py",
    "from pydantic import BaseModel, Field, field_validator, model_validator",
    "from pydantic import BaseModel, Field, computed_field, field_validator, model_validator",
)

replace_once(
    "packages/compare-connector/src/compare_connector/models_output.py",
    '''    currency: str = Field(
        default="rub",
        description="Currency of price_native, lowercase ISO code. Only 'rub' offers enter the ranking.",
    )
    price_native: float | None = Field(''',
    '''    currency: str = Field(
        default="rub",
        description="Currency of price_native, lowercase ISO code. Only 'rub' offers enter the ranking.",
    )

    @computed_field(
        return_type=bool, description="True when the adapter passed currency to this model; not raw-store proof."
    )
    @property
    def currency_explicit(self) -> bool:
        """Whether currency was explicitly supplied to this model constructor."""
        return "currency" in self.model_fields_set

    price_native: float | None = Field(''',
)

insertions = {
    "packages/compare-connector/src/compare_connector/adapters.py": [
        "mvideo", "eldorado", "nix",
    ],
    "packages/compare-connector/src/compare_connector/adapters_grocery.py": [
        "vkusvill", "globus", "magnit",
    ],
    "packages/compare-connector/src/compare_connector/adapters_verticals.py": [
        "uteka", "zdravcity", "eapteka", "domlenta", "baucenter", "maxidom",
    ],
}

for path, sources in insertions.items():
    for source in sources:
        replace_once(
            path,
            f'                source="{source}",\n                ',
            f'                source="{source}",\n                currency="rub",\n                ',
        )

print("BUYWISE currency-provenance compatibility patch applied.")
