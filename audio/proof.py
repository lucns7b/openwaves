"""Execute the synthetic add -> AAC/HLS -> independent decode proof."""
import json
import tempfile
from pathlib import Path
from uuid import uuid4

from .pipeline import initialize_keys, render
from .synthetic import synthesize


def main():
    with tempfile.TemporaryDirectory(prefix="openwaves-proof-") as tmp:
        root = Path(tmp)
        synthesize(root / "input.wav")
        initialize_keys(root / "keys")
        report = render(root / "input.wav", root / "hls", root / "keys", uuid4(), uuid4())
        print(json.dumps({"codec": "AAC-LC 192k", "duration": report["duration"],
                          "recovered": report["payload"], "segments": len(report["segments"])}))


if __name__ == "__main__":
    main()
