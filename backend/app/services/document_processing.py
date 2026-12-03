"""Resource bounds for parsers that eagerly open zipped document parts."""
from pathlib import Path
from zipfile import ZipFile

from app.core.config import settings


def check_archive_size(path: Path | str) -> None:
    # Bound decoded parts using the existing extracted-text budget and the
    # maximum of four UTF-8 bytes per character.
    limit = settings.book_max_chars * 4
    with ZipFile(path) as archive:
        if sum(part.file_size for part in archive.infolist()) > limit:
            raise ValueError("El documento descomprimido supera el límite de procesamiento")
