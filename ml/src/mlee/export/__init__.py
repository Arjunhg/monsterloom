"""Export of trained models as game artifacts (living-ecosystem-engine task 4.3).

- `payloads`: library model → payload dict, one function per kind.
- `artifact`: build (validate, cost, golden vectors, manifest, model card), write and verify.
- `promote`: copy a verified artifact into `public/models/` and update `index.json`.
- `canonical`: RFC 8785 canonical JSON, matching JavaScript's `JSON.stringify`.
- `reference`: float64 Python versions of the game's evaluators.
"""

from mlee.export.artifact import (
    Artifact,
    ExportError,
    FeatureSchema,
    ModelCard,
    build_artifact,
    verify_artifact_dir,
)

__all__ = ["Artifact", "ExportError", "FeatureSchema", "ModelCard", "build_artifact", "verify_artifact_dir"]
