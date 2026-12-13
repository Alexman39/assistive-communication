import csv
import json
import math

import pytest

from wer import align, corpus, main, normalise, wer


def test_identical_is_zero():
    a = wer("Καλημέρα σας", "Καλημέρα σας")
    assert (a.wer, a.hits, a.errors) == (0.0, 2, 0)


def test_counts_each_error_type():
    # ref: a b c d ; hyp: a x c d e  -> 1 substitution, 1 insertion
    a = align("a b c d".split(), "a x c d e".split())
    assert (a.substitutions, a.deletions, a.insertions) == (1, 0, 1)
    assert a.wer == pytest.approx(2 / 4)


def test_deletion():
    a = align("ένα δύο τρία".split(), "ένα τρία".split())
    assert (a.substitutions, a.deletions, a.insertions, a.hits) == (0, 1, 0, 2)


def test_wer_can_exceed_one():
    assert align(["α"], ["β", "γ", "δ"]).wer == pytest.approx(3.0)


def test_empty_reference():
    assert align([], []).wer == 0.0
    assert math.isinf(align([], ["x"]).wer)


def test_case_and_final_sigma_are_normalised():
    assert normalise("ΚΑΛΟΣ") == normalise("καλος")  # Σ and ς both fold to σ


def test_greek_punctuation_removed():
    assert normalise("Τι κάνεις; Καλά· ευχαριστώ!") == "τι κάνεισ καλά ευχαριστώ"


def test_accents_matter_in_strict_but_not_relaxed():
    assert wer("πότε", "ποτέ").wer == 1.0
    assert wer("πότε", "ποτέ", strip_diacritics=True).wer == 0.0
    assert wer("προϊόν", "προιον", strip_diacritics=True).wer == 0.0


def test_nfc_and_nfd_inputs_are_equal():
    composed = "ά"
    decomposed = "ά"
    assert wer(composed, decomposed).wer == 0.0


def test_numbers_are_not_normalised():
    assert wer("τρία μήλα", "3 μήλα").substitutions == 1


def test_corpus_wer_is_pooled_not_averaged():
    rows = [
        {"id": "1", "reference": "α β γ δ ε ζ η θ ι κ", "hypothesis": "α β γ δ ε ζ η θ ι κ"},  # 0/10
        {"id": "2", "reference": "λ", "hypothesis": "μ"},  # 1/1
    ]
    r = corpus(rows)
    assert r["corpus"]["strict"]["wer"] == round(1 / 11, 4)  # mean of per-item WER would be 0.5


def test_cli_end_to_end(tmp_path, capsys):
    path = tmp_path / "results.csv"
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["id", "reference", "hypothesis"])
        w.writeheader()
        w.writerow({"id": "P01", "reference": "Καλημέρα, τι κάνετε;", "hypothesis": "καλημέρα τι κανετε"})
    out = tmp_path / "report.json"
    assert main([str(path), "--json", str(out)]) == 0
    printed = capsys.readouterr().out
    assert "strict   WER=0.3333" in printed
    assert "relaxed  WER=0.0" in printed
    assert json.loads(out.read_text(encoding="utf-8"))["items"][0]["id"] == "P01"
