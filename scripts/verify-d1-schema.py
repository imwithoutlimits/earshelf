#!/usr/bin/env python3
"""Validate the checked-in fresh D1 schemas using SQLite's DDL engine."""
import pathlib
import sqlite3

ROOT = pathlib.Path(__file__).resolve().parents[1]
EXPECTED = {
    'earshelf': {'documents', 'document_chunks', 'document_pronunciations', 'subscriptions', 'entitlements', 'trials', 'usage_counters', 'profiles', 'research_jobs', 'vaults'},
    'tapestry': {'translations', 'bible_verses', 'cross_references', 'original_verses', 'original_languages', 'wells', 'well_items', 'subscriptions', 'entitlements', 'trials', 'profiles'},
}
for app, required in EXPECTED.items():
    db = sqlite3.connect(':memory:')
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript((ROOT / 'd1' / f'{app}-complete.sql').read_text())
    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
    missing = required - tables
    if missing:
        raise SystemExit(f'{app}: missing required tables: {sorted(missing)}')
    expected_count = 74 if app == 'earshelf' else 75
    if len(tables) != expected_count:
        raise SystemExit(f'{app}: expected {expected_count} tables, found {len(tables)}')
    schema_map_path = ROOT / 'workers' / f'{app}-api' / 'src' / 'schema-map.ts'
    schema_map_source = schema_map_path.read_text()
    schema_map = __import__('json').loads(schema_map_source.split(' = ', 1)[1].rstrip().removesuffix(';'))
    if set(schema_map) != tables:
        raise SystemExit(f'{app}: Worker schema-map table list differs from D1 schema')
    for table, columns in schema_map.items():
        actual = [row[1] for row in db.execute(f'PRAGMA table_info(\"{table}\")')]
        if columns != actual:
            raise SystemExit(f'{app}: Worker schema-map columns differ for {table}')
    # Confirm SQLite accepts the reset sequence and schema can be reapplied cleanly.
    reset = sqlite3.connect(':memory:')
    reset.execute('PRAGMA foreign_keys=ON')
    reset.executescript((ROOT / 'd1' / f'{app}-complete.sql').read_text())
    reset.executescript((ROOT / 'd1' / f'{app}-reset.sql').read_text())
    reset.executescript((ROOT / 'd1' / f'{app}-complete.sql').read_text())
    print(f'{app}: OK — {len(tables)} tables, required application tables present, reset/reapply verified')
