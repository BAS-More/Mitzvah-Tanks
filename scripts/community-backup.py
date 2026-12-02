#!/usr/bin/env python3
"""Snapshot or restore one offline community SQLite DB and its private object directory."""
import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path


def fingerprint(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def files(directory):
    result = {}
    for path in sorted(directory.rglob('*')):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise ValueError('The source must contain only regular directories and files')
        if path.is_file():
            result[path.relative_to(directory).as_posix()] = fingerprint(path)
    return result


def check_db(conn, objects):
    if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)] or conn.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('Database integrity checks failed')
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='field_shifts'").fetchone():
        raise ValueError('Missing field roster schema')
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='field_media_parts'").fetchone():
        return
    media_rows = conn.execute('SELECT id,bytes,sha256,completed_at FROM field_media ORDER BY id')
    for media, total_bytes, total_hash, completed in media_rows:
        rows = conn.execute('SELECT part,bytes,sha256 FROM field_media_parts WHERE media_id=? ORDER BY part', (media,))
        complete_hash, size_read = hashlib.sha256(), 0
        for index, (part, size, expected) in enumerate(rows):
            obj = (objects / 'private-field-original' / 'v1' / str(media) / str(part)).resolve()
            if not obj.is_relative_to(objects.resolve()) or not obj.is_file() or obj.stat().st_size != size or fingerprint(obj) != expected:
                raise ValueError('An indexed private media part is missing or differs from its stored checksum')
            if completed:
                if part != index:
                    raise ValueError('Completed original has a missing part')
                with obj.open('rb') as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                        complete_hash.update(chunk); size_read += len(chunk)
        if completed and (size_read != total_bytes or complete_hash.hexdigest() != total_hash):
            raise ValueError('Reassembled original differs from its recorded checksum')


def copy_tree(source, target):
    before = files(source)
    shutil.copytree(source, target)
    if files(target) != before or files(source) != before:
        raise ValueError('Object files changed during the snapshot')
    return before


def create_backup(db, objects, stage):
    if not db.is_file() or not objects.is_dir():
        raise ValueError('Supply an existing database file and object directory')
    snapshot = stage / 'snapshot.sqlite'
    with closing(sqlite3.connect(db.as_uri() + '?mode=ro', uri=True)) as source, closing(sqlite3.connect(snapshot)) as dest:
        source.backup(dest)
        manifest_objects = copy_tree(objects, stage / 'objects')
        check_db(dest, stage / 'objects')
        with (stage / 'database.sql').open('x', encoding='utf-8', newline='\n') as output:
            for line in dest.iterdump():
                output.write(line + '\n')
    snapshot.unlink()
    manifest = {'format': 1, 'sqlSHA256': fingerprint(stage/'database.sql'), 'objects': manifest_objects}
    (stage/'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')


def sql_guard(action, a, b, database, trigger):
    if (action in (sqlite3.SQLITE_ATTACH,sqlite3.SQLITE_DETACH) or
            action == sqlite3.SQLITE_FUNCTION and (b or '').lower() == 'load_extension' or
            action == sqlite3.SQLITE_PRAGMA and (a or '').lower() == 'writable_schema'):
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK


def restore_backup(source, stage):
    for name in ('manifest.json','database.sql','objects'):
        if (source/name).is_symlink():
            raise ValueError('Backup cannot contain symbolic links')
    meta = json.loads((source/'manifest.json').read_text(encoding='utf-8'))
    sql = source/'database.sql'
    if meta.get('format') != 1 or fingerprint(sql) != meta.get('sqlSHA256'):
        raise ValueError('Backup SQL fingerprint or format does not match')
    if copy_tree(source/'objects', stage/'objects') != meta.get('objects'):
        raise ValueError('Backup object manifest differs')
    with closing(sqlite3.connect(stage/'database.sqlite')) as conn:
        conn.set_authorizer(sql_guard)
        # iterdump orders tables by name. Check all relationships after restore.
        conn.executescript(sql.read_text(encoding='utf-8'))
        conn.execute('PRAGMA foreign_keys=ON')
        check_db(conn, stage/'objects')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='action',required=True)
    create = sub.add_parser('create'); create.add_argument('db',type=Path); create.add_argument('objects',type=Path); create.add_argument('output',type=Path)
    restore = sub.add_parser('restore'); restore.add_argument('backup',type=Path); restore.add_argument('output',type=Path)
    a = p.parse_args(); os.umask(0o077)
    output = a.output.resolve()
    inputs = [a.db.resolve(),a.objects.resolve()] if a.action=='create' else [a.backup.resolve()]
    if a.output.is_symlink() or output.exists() or any(output.is_relative_to(x) or x.is_relative_to(output) for x in inputs):
        p.error('Choose a new output directory outside the inputs')
    output.parent.mkdir(parents=True, exist_ok=True)
    # Stage under a new private parent so failures never leave a partial restore at output.
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        stage = Path(temporary)/'stage'; stage.mkdir(mode=0o700)
        if a.action=='create': create_backup(*inputs,stage)
        else: restore_backup(inputs[0],stage)
        if output.exists(): raise FileExistsError(output)
        stage.rename(output)
    print('Verified', a.action, output)


if __name__ == '__main__': main()
