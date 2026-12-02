"""İETT GTFS dosyalarındaki bozuk Türkçe karakterleri düzeltir (ör. 'KADIKÃ–Y' -> 'KADIKÖY').

Kaynak dosyalar UTF-8 baytları cp1252 sanılıp tekrar UTF-8'e çevrilmiş (çift kodlama).
  python gtfs_karakter_duzelt.py ../ham/gtfs/*.csv      -> aynı klasöre *_duzgun.csv yazar
"""
import sys
from pathlib import Path


def _bayt(ch):
    try:
        return ch.encode("cp1252")
    except UnicodeEncodeError:
        o = ord(ch)
        if o < 256:
            return bytes([o])
        raise


def duzelt(s: str) -> str:
    out, i = [], 0
    # satır satır dene; çözülemeyen satırı olduğu gibi bırak
    for satir in s.splitlines(keepends=True):
        try:
            out.append(b"".join(_bayt(c) for c in satir).decode("utf-8"))
        except (UnicodeEncodeError, UnicodeDecodeError):
            out.append(satir)
    return "".join(out)


if __name__ == "__main__":
    for p in map(Path, sys.argv[1:]):
        if p.stem.endswith("_duzgun"):
            continue
        t = p.read_text(encoding="utf-8-sig")
        q = p.with_name(p.stem + "_duzgun" + p.suffix)
        q.write_text(duzelt(t), encoding="utf-8")
        print(p.name, "->", q.name)
