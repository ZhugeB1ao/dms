#!/usr/bin/env python3
"""
FS-6 OCR benchmark harness for Vietnamese PDF and image scans.
Evaluates Tesseract (vie+eng) latency, extracted character counts, and
relative similarity against embedded PDF text (plus degraded low-DPI scans).
"""

import argparse
import difflib
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

DEFAULT_SAMPLE_DIR = Path(
    "/Users/gbao/Code/University/GraduationThesis/rag-graduation-thesis/docs"
)


def find_samples(input_dir: Path, max_files: int) -> list[Path]:
    exts = {".pdf", ".png", ".jpg", ".jpeg", ".webp"}
    files = sorted(
        p for p in input_dir.iterdir() if p.is_file() and p.suffix.lower() in exts
    )
    return files[:max_files]


def run_cmd(cmd: list[str], timeout: int = 120) -> str:
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
    if res.returncode != 0:
        raise RuntimeError(res.stderr.strip() or f"exit {res.returncode}")
    return res.stdout


def extract_reference_text(pdf_path: Path, page: int = 1) -> str | None:
    if not shutil.which("pdftotext"):
        return None
    try:
        return run_cmd(["pdftotext", "-f", str(page), "-l", str(page), str(pdf_path), "-"])
    except RuntimeError:
        return None


def similarity(ref: str, hyp: str) -> float:
    ref_norm = " ".join(ref.split())
    hyp_norm = " ".join(hyp.split())
    if not ref_norm:
        return 0.0
    return difflib.SequenceMatcher(None, ref_norm, hyp_norm).ratio()


def ocr_image(image_path: Path, lang: str, psm: int) -> tuple[str, float]:
    start = time.perf_counter()
    text = run_cmd(
        ["tesseract", str(image_path), "stdout", "-l", lang, "--psm", str(psm)]
    )
    elapsed = time.perf_counter() - start
    return text.strip(), elapsed


def evaluate_file(path: Path, lang: str, psm: int, dpi: int, degraded: bool) -> dict:
    with tempfile.TemporaryDirectory(prefix="fs6-bench-") as tmp:
        tmp_dir = Path(tmp)
        target_img = path
        ref_text = None
        if path.suffix.lower() == ".pdf":
            if not shutil.which("pdftoppm"):
                raise RuntimeError("pdftoppm is required to rasterize PDF pages")
            prefix = tmp_dir / "page"
            run_cmd(["pdftoppm", "-png", "-f", "1", "-l", "1", "-r", str(dpi), str(path), str(prefix)])
            imgs = sorted(tmp_dir.glob("page*.png"))
            if not imgs:
                raise RuntimeError("pdftoppm produced no output")
            target_img = imgs[0]
            ref_text = extract_reference_text(path, page=1)

        ocr_text, sec = ocr_image(target_img, lang, psm)
        rel_sim = similarity(ref_text, ocr_text) if ref_text else None

        degraded_sim = None
        if degraded and shutil.which("pdftoppm") and path.suffix.lower() == ".pdf":
            low_prefix = tmp_dir / "low"
            run_cmd(["pdftoppm", "-png", "-gray", "-f", "1", "-l", "1", "-r", "120", str(path), str(low_prefix)])
            low_imgs = sorted(tmp_dir.glob("low*.png"))
            if low_imgs and ref_text:
                low_text, _ = ocr_image(low_imgs[0], lang, psm)
                degraded_sim = similarity(ref_text, low_text)

        return {
            "file": path.name,
            "elapsed_s": sec,
            "chars": len(ocr_text),
            "similarity": rel_sim,
            "degraded_similarity": degraded_sim,
        }


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark FS-6 Vietnamese OCR")
    parser.add_argument("--input", type=Path, default=DEFAULT_SAMPLE_DIR)
    parser.add_argument("--max-files", type=int, default=5)
    parser.add_argument("--dpi", type=int, default=300)
    parser.add_argument("--lang", default="vie+eng")
    parser.add_argument("--psm", type=int, default=6)
    parser.add_argument("--degraded", action="store_true", help="Also test 120 DPI grayscale low-quality scan")
    args = parser.parse_args()

    if not shutil.which("tesseract"):
        print("ERROR: `tesseract` binary not found in PATH.", file=sys.stderr)
        print("Install on macOS: brew install tesseract tesseract-lang", file=sys.stderr)
        print("Or run inside document-service container where tesseract-ocr-vie is installed.", file=sys.stderr)
        return 2

    if not args.input.is_dir():
        print(f"ERROR: Sample directory not found: {args.input}", file=sys.stderr)
        return 1

    samples = find_samples(args.input, args.max_files)
    if not samples:
        print(f"ERROR: No PDF/image samples found in {args.input}", file=sys.stderr)
        return 1

    print(f"Engine: tesseract ({args.lang}, psm={args.psm}, dpi={args.dpi}) | Samples: {len(samples)}")
    for sample in samples:
        try:
            row = evaluate_file(sample, args.lang, args.psm, args.dpi, args.degraded)
            sim_str = f"{row['similarity'] * 100:.1f}%" if row["similarity"] is not None else "n/a"
            deg_str = f"{row['degraded_similarity'] * 100:.1f}%" if row["degraded_similarity"] is not None else "n/a"
            print(
                f"- {row['file']} | {row['elapsed_s']:.2f}s | chars={row['chars']} "
                f"| sim@{args.dpi}dpi={sim_str} | low120dpi={deg_str}"
            )
        except Exception as exc:
            print(f"- {sample.name} | FAILED: {exc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
