"""What a cold start may load."""

from __future__ import annotations

import subprocess
import sys
import unittest
from pathlib import Path


class ColdStartTests(unittest.TestCase):
    def test_importing_the_app_does_not_load_pillow_or_lxml(self) -> None:
        loaded = subprocess.run(
            [
                sys.executable,
                "-c",
                "import sys, main; print([m for m in ('PIL', 'lxml') if m in sys.modules])",
            ],
            cwd=Path(__file__).parent.parent,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(loaded.stdout.strip(), "[]")


if __name__ == "__main__":
    unittest.main()
