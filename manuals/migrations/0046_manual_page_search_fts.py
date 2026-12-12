from django.db import OperationalError, migrations


PAGE_MODELS = (
    "ManualPDFPage",
    "ManualFilePDFPage",
    "CommonManualPDFPage",
    "OtherManualPDFPage",
)


def create_page_search_indexes(apps, schema_editor):
    if schema_editor.connection.vendor != "sqlite":
        return

    with schema_editor.connection.cursor() as cursor:
        try:
            cursor.execute(
                "CREATE VIRTUAL TABLE temp.manual_search_fts_probe "
                "USING fts5(text, tokenize='trigram')"
            )
        except OperationalError as error:
            if not any(
                message in str(error).lower()
                for message in ("no such module: fts5", "no such tokenizer: trigram")
            ):
                raise
            return
        cursor.execute("DROP TABLE temp.manual_search_fts_probe")

    for model in PAGE_MODELS:
        table = apps.get_model("manuals", model)._meta.db_table
        index = f"{table}_search_fts"
        schema_editor.execute(
            f"CREATE VIRTUAL TABLE {index} USING fts5("
            f"text, content='{table}', content_rowid='id', tokenize='trigram')"
        )
        schema_editor.execute(
            f"CREATE TRIGGER {index}_insert AFTER INSERT ON {table} BEGIN "
            f"INSERT INTO {index}(rowid, text) VALUES (new.id, new.text); END"
        )
        schema_editor.execute(
            f"CREATE TRIGGER {index}_delete AFTER DELETE ON {table} BEGIN "
            f"INSERT INTO {index}({index}, rowid, text) VALUES ('delete', old.id, old.text); END"
        )
        schema_editor.execute(
            f"CREATE TRIGGER {index}_update AFTER UPDATE OF id, text ON {table} BEGIN "
            f"INSERT INTO {index}({index}, rowid, text) VALUES ('delete', old.id, old.text); "
            f"INSERT INTO {index}(rowid, text) VALUES (new.id, new.text); END"
        )
        # Build from pages already extracted, without reopening the PDFs.
        schema_editor.execute(f"INSERT INTO {index}({index}) VALUES ('rebuild')")


def drop_page_search_indexes(apps, schema_editor):
    if schema_editor.connection.vendor != "sqlite":
        return

    for model in PAGE_MODELS:
        table = apps.get_model("manuals", model)._meta.db_table
        index = f"{table}_search_fts"
        for action in ("insert", "delete", "update"):
            schema_editor.execute(f"DROP TRIGGER IF EXISTS {index}_{action}")
        schema_editor.execute(f"DROP TABLE IF EXISTS {index}")


class Migration(migrations.Migration):
    dependencies = [("manuals", "0045_portal_home_media_names")]

    operations = [
        migrations.RunPython(create_page_search_indexes, drop_page_search_indexes)
    ]
