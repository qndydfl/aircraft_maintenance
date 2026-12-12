import re

from django.conf import settings
from django.db import connections
from django.db.models.expressions import RawSQL


def narrow_manual_search_candidates(querysets, required_literal):
    """Select FTS candidates only; the caller still applies the original filters."""
    if not getattr(settings, "MANUAL_SEARCH_FTS_ENABLED", True):
        return querysets

    # The old icontains test must require this exact contiguous substring.
    # Restrict to ASCII so the index's Unicode case folding cannot narrow matches.
    parts = re.findall(r"[a-zA-Z0-9][a-zA-Z0-9/_-]{2,}", required_literal)
    if not parts:
        return querysets

    alias = querysets[0].db
    connection = connections[alias]
    if connection.vendor != "sqlite" or any(qs.db != alias for qs in querysets):
        return querysets

    names = [f"{qs.model._meta.db_table}_search_fts" for qs in querysets]
    placeholders = ", ".join(["%s"] * len(names))
    with connection.cursor() as cursor:
        cursor.execute(
            f"SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ({placeholders})",
            names,
        )
        available = {name for (name,) in cursor.fetchall()}

    term = f'"{max(parts, key=len)}"'
    return tuple(
        qs.filter(
            pk__in=RawSQL(
                f"SELECT rowid FROM {connection.ops.quote_name(name)} "
                f"WHERE {connection.ops.quote_name(name)} MATCH %s",
                (term,),
            )
        )
        if name in available else qs
        for qs, name in zip(querysets, names)
    )
