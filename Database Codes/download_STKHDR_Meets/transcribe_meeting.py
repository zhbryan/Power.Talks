"""transcribe_meeting.py -- turn a recorded ERCOT meeting into a transcript.

Step 1 of the meeting-report pipeline. Reads the mp3 that webex_recorder.py
left beside a meeting's documents and writes two files into that meeting's
`Quick runs/` folder:

    Quick runs/<CMTE>-<DATE> Transcript.txt    readable, [HH:MM:SS] per segment
    Quick runs/<CMTE>-<DATE> Transcript.json   segments with start/end seconds

`Quick runs/` is deliberate. Everything that scans a meeting folder for
documents -- the group homepage manifest, the timeline's counts, the profile
builder, the summariser -- takes files only, so a transcript dropped in a
subfolder can never surface on the website as though ERCOT had published it.
A .txt beside the mp3 would have.

Engine: faster-whisper (CTranslate2), which decodes through PyAV. Pin
`av<16`: PyAV 16 dropped the `metadata_errors` argument that faster-whisper
1.2 still passes to av.open(), and a fresh `pip install faster-whisper` takes
the newest PyAV and fails on the first file it opens. Defaults to distil-large-v3 in float16
on the GPU, which fits a 6 GB card that is also driving a display and runs a
three-hour meeting in well under half an hour. Falls back to int8 on the CPU
if CUDA is missing or the model will not load, so a driver update can slow the
nightly run down but cannot stop it.

Two things matter for accuracy on ERCOT audio:

  * Voice activity detection. Stakeholder calls hold long silences -- waiting
    for a presenter, muted deliberation -- and without VAD, Whisper
    hallucinates speech into them ("Thank you." repeated for a minute).
  * The vocabulary prompt. Whisper has never heard "NOGRR" or "RTC+B" and will
    write "no grr" and "RTC plus B". Seeding the decoder with the real
    acronyms costs nothing and fixes most of them.

Usage:
    python transcribe_meeting.py --committee WMS --date 2026-12-02
    python transcribe_meeting.py --audio "<path to .mp3>"
    python transcribe_meeting.py --committee WMS --date 2026-12-02 --force

Exit codes: 0 wrote a transcript (or one already existed), 1 could not.
"""

import argparse
import json
import logging
import os
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
MEETS_ROOT = PROJECT_ROOT / "Documents Database" / "ERCOT.STKHDR.MEETS"

DEFAULT_MODEL = "distil-large-v3"
DEFAULT_DEVICE = "cuda"
DEFAULT_COMPUTE = "float16"

# Seeded into the decoder so the acronyms come out as ERCOT writes them. Keep
# this under ~200 tokens: Whisper truncates a long initial_prompt from the
# left, and anything past the limit silently does nothing.
VOCAB_PROMPT = (
    "ERCOT stakeholder meeting. Terms used: NPRR, NOGRR, PGRR, SCR, RMGRR, "
    "COPMGRR, VCMRR, OBDRR, RRGRR, TAC, WMS, ROS, PRS, QMWG, SAWG, CMWG, "
    "RTC+B, ancillary services, ECRS, RRS, Non-Spin, RUC, SCED, CRR, LMP, "
    "resource adequacy, nodal protocols, Load Serving Entity, QSE, TDSP, "
    "Reliability Unit Commitment, Operating Day, Settlement Interval."
)


# Deliberately conservative repairs for the mis-hearings that survive the
# vocabulary prompt. Whisper reliably drops the second R of a revision-request
# code ("NPR 1264") and mangles PUCT and ERCOT; it does not invent the digits,
# which is the part that carries the meaning. Each pattern must be unable to
# match an ordinary English word -- a substitution that fires on real speech is
# worse than the error it fixes, because the reader cannot see it happen.
TERM_FIXES = [
    (re.compile(r"\bN\.?\s?P\.?\s?R\.?\s?R?\.?[\s-]?(\d{3,4})\b", re.I), r"NPRR\1"),
    (re.compile(r"\bno[\s-]?g\.?\s?r\.?\s?r\.?[\s-]?(\d{3,4})\b", re.I), r"NOGRR\1"),
    (re.compile(r"\bp\.?\s?g\.?\s?r\.?\s?r\.?[\s-]?(\d{3,4})\b", re.I), r"PGRR\1"),
    (re.compile(r"\b(?:buct|puc\s?t|p\.?\s?o\.?\s?c\.?\s?t)\b", re.I), "PUCT"),
    (re.compile(r"\b(?:ericot|aircot|air\s?cot)\b", re.I), "ERCOT"),
    (re.compile(r"\bRTC\s?(?:plus|\+)\s?B\b", re.I), "RTC+B"),
]


def normalize_terms(text: str) -> tuple:
    """Repair the ERCOT terms Whisper reliably mis-hears. Returns (text, n)."""
    fixed = 0
    for pat, repl in TERM_FIXES:
        text, n = pat.subn(repl, text)
        fixed += n
    return text, fixed


def meeting_dir(committee: str, date: str) -> Path:
    return MEETS_ROOT / committee / date


def find_audio(folder: Path) -> Path | None:
    """The recorder's mp3 for this meeting, newest first if it ever ran twice."""
    mp3s = sorted(folder.glob("*.mp3"), key=lambda p: p.stat().st_mtime,
                  reverse=True)
    return mp3s[0] if mp3s else None


def transcript_paths(folder: Path, committee: str, date: str):
    quick = folder / "Quick runs"
    stem = f"{committee}-{date} Transcript"
    return quick / f"{stem}.txt", quick / f"{stem}.json"


def add_cuda_dlls() -> list:
    """Put the pip-installed CUDA runtime where CTranslate2 will find it.

    The nvidia-cublas-cu12 / nvidia-cudnn-cu12 wheels drop their DLLs under
    site-packages/nvidia/<lib>/bin, which is nowhere Windows looks, so the
    first encode fails with "Library cublas64_12.dll is not found" -- long
    after the model itself loaded cleanly, which is what makes it look like a
    broken GPU rather than a missing path.

    Both mechanisms are needed. os.add_dll_directory covers loaders that pass
    LOAD_LIBRARY_SEARCH_* flags; CTranslate2 does not -- it asks for the DLL
    by bare name, and that search reads PATH. Setting only the first is why
    this looked fixed and was not.
    """
    try:
        import nvidia
    except ImportError:
        return []
    found = []
    for root in getattr(nvidia, "__path__", []):
        for sub in sorted(Path(root).glob("*/bin")):
            if not any(sub.glob("*.dll")):
                continue
            found.append(str(sub))
            if hasattr(os, "add_dll_directory"):
                try:
                    os.add_dll_directory(str(sub))
                except OSError:
                    pass
    if found:
        os.environ["PATH"] = os.pathsep.join(found + [os.environ.get("PATH", "")])
    return found


def hms(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def _warmup_features(model):
    """One silent 30-second window, shaped as the encoder expects it."""
    import ctranslate2
    import numpy as np
    fe = model.feature_extractor
    n_mels = fe.mel_filters.shape[0]
    mel = np.zeros((n_mels, fe.nb_max_frames), dtype=np.float32)
    return ctranslate2.StorageView.from_array(np.ascontiguousarray(mel[None]))


def load_model(model_name: str, device: str, compute: str):
    """The requested model, or the CPU if the GPU will not have it.

    Returns (model, description). A GPU failure here is worth one loud line in
    the log and nothing more: a transcript produced slowly still produces a
    report, and the alternative is a nightly run that fails whenever a driver
    update lands.
    """
    from faster_whisper import WhisperModel

    if device == "cuda":
        libs = add_cuda_dlls()
        if not libs:
            logging.warning("No pip CUDA runtime found (nvidia-cublas-cu12 / "
                            "nvidia-cudnn-cu12); the GPU attempt will likely fail")
        try:
            m = WhisperModel(model_name, device="cuda", compute_type=compute)
            # Force the lazy CUDA load now, on a second of silence. Without
            # this the missing-DLL error surfaces mid-transcription, past
            # every fallback, and a three-hour run dies on its first encode.
            m.model.encode(_warmup_features(m), to_cpu=False)
            return m, f"{model_name} / {compute} / cuda"
        except Exception as e:
            logging.warning("GPU unavailable (%s); falling back to CPU, which "
                            "is several times slower", e)
    m = WhisperModel(model_name, device="cpu", compute_type="int8",
                     cpu_threads=min(16, os.cpu_count() or 4))
    return m, f"{model_name} / int8 / cpu"


def transcribe(audio: Path, txt_path: Path, json_path: Path,
               model_name: str, device: str, compute: str,
               language: str = "en", normalize: bool = True) -> dict:
    model, described = load_model(model_name, device, compute)
    logging.info("Transcribing %s with %s", audio.name, described)

    started = time.time()
    segments, info = model.transcribe(
        str(audio),
        language=language,
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 1000},
        initial_prompt=VOCAB_PROMPT,
        condition_on_previous_text=False,   # stops one hallucination from
                                            # seeding the next segment
    )

    # `segments` is a generator: the work happens as it is consumed, so this
    # loop is the transcription, and the progress line is the only sign of
    # life during a run that can last half an hour.
    rows, lines = [], []
    spoken = 0.0
    next_report = 600.0
    repaired = 0
    for seg in segments:
        text = seg.text.strip()
        if not text:
            continue
        if normalize:
            text, n = normalize_terms(text)
            repaired += n
        rows.append({"start": round(seg.start, 2), "end": round(seg.end, 2),
                     "text": text})
        lines.append(f"[{hms(seg.start)}] {text}")
        spoken = seg.end
        if spoken >= next_report:
            logging.info("  ... %s transcribed (%.1f min elapsed)",
                         hms(spoken), (time.time() - started) / 60)
            next_report += 600.0

    if not rows:
        raise RuntimeError("the recording produced no speech at all")

    elapsed = time.time() - started
    meta = {
        "audio": audio.name,
        "engine": f"faster-whisper {described}",
        "language": info.language,
        "audio_duration_seconds": round(info.duration, 1),
        "speech_duration_seconds": round(spoken, 1),
        "segment_count": len(rows),
        "word_count": sum(len(r["text"].split()) for r in rows),
        "transcribed_in_seconds": round(elapsed, 1),
        "terms_normalized": repaired,
    }

    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps({"meta": meta, "segments": rows},
                                    indent=2, ensure_ascii=False),
                         encoding="utf-8")

    header = [
        f"Transcript — {audio.stem}",
        f"Audio {hms(info.duration)} · {meta['word_count']:,} words · "
        f"{meta['segment_count']:,} segments",
        f"Machine transcription ({described}). Speaker names are not marked; "
        f"the meeting report attributes them."
        + (f" {repaired} ERCOT term(s) repaired automatically." if repaired else ""),
        "",
    ]
    txt_path.write_text("\n".join(header + lines) + "\n", encoding="utf-8")

    logging.info("Transcript: %s (%s of audio in %.1f min, %.1fx realtime)",
                 txt_path.name, hms(info.duration), elapsed / 60,
                 info.duration / elapsed if elapsed else 0)
    return meta


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--committee", help="committee folder, e.g. WMS")
    ap.add_argument("--date", help="meeting date, YYYY-MM-DD")
    ap.add_argument("--audio", help="transcribe this file instead of looking "
                                    "one up by committee and date")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--device", default=DEFAULT_DEVICE, choices=("cuda", "cpu"))
    ap.add_argument("--compute", default=DEFAULT_COMPUTE)
    ap.add_argument("--language", default="en")
    ap.add_argument("--force", action="store_true",
                    help="re-transcribe even if a transcript is already there")
    ap.add_argument("--no-normalize", action="store_true",
                    help="leave the raw Whisper text alone (no NPRR/PUCT repairs)")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    # The model download chatters one INFO line per HTTP request; the run log
    # is for the transcription, not for huggingface_hub's traffic.
    for noisy in ("httpx", "httpx2", "httpcore", "httpcore2", "urllib3",
                  "huggingface_hub", "hf_xet", "filelock"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    if args.audio:
        audio = Path(args.audio)
        folder = audio.parent
        committee = args.committee or folder.parent.name
        date = args.date or folder.name
    else:
        if not (args.committee and args.date):
            ap.error("give --audio, or both --committee and --date")
        committee, date = args.committee, args.date
        folder = meeting_dir(committee, date)
        if not folder.is_dir():
            logging.error("No meeting folder: %s", folder)
            return 1
        audio = find_audio(folder)
        if audio is None:
            logging.error("No recording in %s", folder)
            return 1

    if not audio.is_file():
        logging.error("No such audio file: %s", audio)
        return 1

    txt_path, json_path = transcript_paths(folder, committee, date)
    if txt_path.exists() and json_path.exists() and not args.force:
        logging.info("Transcript already written: %s", txt_path)
        return 0

    try:
        transcribe(audio, txt_path, json_path, args.model, args.device,
                   args.compute, args.language, not args.no_normalize)
    except Exception as e:
        logging.exception("Transcription failed: %s", e)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
