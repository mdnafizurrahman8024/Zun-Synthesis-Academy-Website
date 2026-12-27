"""Run with: python -m unittest discover tests   (needs nothing installed)"""

import os
import sys
import types
import unittest
from pathlib import Path
from unittest import mock
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.modules.setdefault("app.settings", types.ModuleType("app.settings"))  # the real one needs packages

from app.services import review_translate as tr  # noqa: E402


class ReviewTranslateTest(unittest.TestCase):
    def setUp(self):
        tr._kept.clear()

    def ask(self, comment, answers, version=None, key="k"):
        with mock.patch.object(tr, "read_comment", return_value=comment), \
             mock.patch.object(tr, "ask_gemini", side_effect=answers) as gemini, \
             mock.patch.dict(os.environ, {"GEMINI_API_KEY": key}):
            return tr.translate_review("zsa", uuid4(), "en", version or tr.text_hash("ভালো")), gemini

    def test_one_review_is_translated_once(self):
        self.assertEqual(self.ask("ভালো", ["Good"])[0], "Good")
        out, gemini = self.ask("ভালো", [])
        self.assertEqual(out, "Good")
        gemini.assert_not_called()

    def test_hidden_or_changed_reviews_are_not_translated(self):
        for comment in ("", "অন্য কথা"):
            out, gemini = self.ask(comment, [])
            self.assertIsNone(out)
            gemini.assert_not_called()

    def test_a_kept_translation_goes_away_with_its_review(self):
        self.ask("ভালো", ["Good"])
        self.assertIsNone(self.ask("", [])[0])

    def test_the_second_model_helps_and_no_key_is_told(self):
        self.assertEqual(self.ask("ভালো", [OSError(), "Good"])[0], "Good")
        tr._kept.clear()
        with self.assertRaises(tr.NotAvailable), self.assertLogs(tr.logger):
            self.ask("ভালো", [OSError(), OSError()])
        with self.assertRaises(tr.NotAvailable):
            self.ask("ভালো", [], key="")


if __name__ == "__main__":
    unittest.main()
