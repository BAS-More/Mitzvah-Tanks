"""Backup to a folder and restore into an empty site, with the real tool and the built Worker (npm run build first). Made-up records, loopback only."""
import base64, json, os, secrets, shutil, subprocess, sys, tempfile, urllib.request
from pathlib import Path
root = Path(__file__).resolve().parents[2]; sys.path.insert(0, str(root / 'ops/backup'))
import backup as B, datetime as dt
TOOL = root / 'ops/backup/backup.py'; TOKEN, RESTORE = secrets.token_urlsafe(40), secrets.token_urlsafe(40)
with tempfile.TemporaryDirectory() as work:
    p = Path(work); drive = p / 'Drive folder'; drive.mkdir(); state = p / 'state'
    def tool(*args, ok=True, token=''):
        r = subprocess.run([sys.executable, str(TOOL), '--state', str(state), *map(str, args)], capture_output=True, text=True, env={**os.environ, 'MT_BACKUP_TOKEN': token, 'MT_BACKUP_QUIET': '1', 'MT_BACKUP_WAIT': '0'})
        assert (r.returncode == 0) == ok, r.stdout + r.stderr; assert TOKEN not in r.stdout + r.stderr and RESTORE not in r.stdout + r.stderr; return r.stdout + r.stderr
    tool('keygen', p / 'key'); tool('keygen', p / 'key', ok=False); tool('keygen', p / 'other'); public = (p / 'key/public.txt').read_text().strip()
    host = subprocess.Popen(['node', 'qa-support/backup-server.mjs'], cwd=root, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env={**os.environ, 'MT_SITES': json.dumps({'source': {'FIELD_BACKUP_TOKEN': TOKEN, 'FIELD_BACKUP_PUBLIC_KEY': public}, 'target': {'FIELD_RESTORE_TOKEN': RESTORE}})})
    try:
        ports = dict(host.stdout.readline().split() for _ in range(2)); src, dst = ('http://127.0.0.1:' + ports[i] for i in '01')
        get = lambda u: urllib.request.urlopen(u).read(); mode = lambda m: get(src + '/__mode/' + m)
        assert 'not set up' in tool('run', ok=False)
        for bad in ('http://example.invalid', 'https://example.invalid/x', 'https://u@example.invalid'): tool('init', bad, drive, p / 'key/public.txt', ok=False, token=TOKEN)
        tool('init', src, drive, p / 'key/public.txt', ok=False, token='short'); tool('init', src, drive, p / 'other/public.txt', token=TOKEN); assert 'another unlocking key' in tool('run', ok=False); tool('init', src, drive, p / 'key/public.txt', token=TOKEN)
        if os.name != 'nt':
            for f in (p / 'key/private.pem', state / 'config.json'): assert f.stat().st_mode & 0o077 == 0, f
            for d in (p / 'key', state): assert d.stat().st_mode & 0o077 == 0, d
        if os.name == 'nt': assert TOKEN not in (state / 'config.json').read_text() and base64.b64encode(TOKEN.encode()).decode() not in (state / 'config.json').read_text()
        assert 'no backup' in tool('check', ok=False); tool('run'); one, = B.backups(drive, B.record(state)); tool('check'); assert 'Not due' in tool('run', '--if-due') and len(list(drive.iterdir())) == 1
        assert 'Good: ' in tool('verify', one, p / 'key/private.pem'); assert 'wrong key' in tool('verify', one, p / 'other/private.pem', ok=False)
        # damage: a changed byte, a missing end, chunks swapped, and a file swapped for another one
        raw = one.read_bytes(); items = list(B.chunks(one))
        def made(parts):
            f = p / 'bad.mtbackup'; f.write_bytes(B.MAGIC + b''.join(r.encode() + B.struct.pack('>IQ', i, len(d)) + d for r, i, d in parts)); return f
        (p / 'cut.mtbackup').write_bytes(raw[:-1]); (p / 'flip.mtbackup').write_bytes(raw[:-5] + bytes([raw[-5] ^ 1]) + raw[-4:])
        swapped = [items[0], (items[1][0], 1, items[2][2]), (items[2][0], 2, items[1][2]), *items[3:]]
        for f in (p / 'cut.mtbackup', p / 'flip.mtbackup', made(items[:-1]), made([items[0], items[2], items[1], *items[3:]]), made(swapped), made(items[1:]), made([*items, items[-1]])): tool('verify', f, p / 'key/private.pem', '--sha256', B.file_sha(f), ok=False) if f.name != 'bad.mtbackup' else None
        for parts in (items[:-1], [items[0], items[2], items[1], *items[3:]], swapped, items[1:], [*items, items[-1]]): tool('verify', made(parts), p / 'key/private.pem', '--sha256', B.file_sha(p / 'bad.mtbackup'), ok=False)
        fake = p / 'swap'; fake.mkdir(); shutil.copy(p / 'flip.mtbackup', fake / one.name); assert 'not the file' in tool('verify', fake / one.name, p / 'key/private.pem', ok=False)
        # a sign-in page, a redirect, constant change and a stopped folder all fail, leave no file and raise an alert; one change is retried
        for m, says in (('login', 'unexpected'), ('cut', 'IncompleteRead'), ('redirect', 'HTTP 302'), ('changealways', 'changed')):
            mode(m); (state / 'ALERT.txt').unlink(missing_ok=True); assert says in tool('run', ok=False); assert B.backups(drive, B.record(state)) == [one] and (state / 'ALERT.txt').exists()
        mode('slow'); os.environ['MT_BACKUP_DEADLINE'] = '1'; assert 'too long' in tool('run', ok=False) and (state / 'ALERT.txt').exists(); del os.environ['MT_BACKUP_DEADLINE']
        # any unexpected fault alerts too: here the record of copies cannot be read
        mode(''); ledger = state / 'sha256.txt'; ledger.rename(state / 'kept'); ledger.mkdir(); (state / 'ALERT.txt').unlink(); tool('run', ok=False); assert (state / 'ALERT.txt').exists(); assert B.backups(drive, {one.name}) == [one]; ledger.rmdir(); (state / 'kept').rename(ledger)
        left = drive / 'fieldbook-20260101T000000Z.partial'; left.write_bytes(b'x'); os.utime(left, (1, 1)); other = drive / 'other.partial'; other.write_bytes(b'x')
        mode(''); drive.rename(p / 'gone'); assert 'Google Drive' in tool('run', ok=False); (p / 'gone').rename(drive)
        mode('changeonce'); tool('run'); mode(''); assert not left.exists() and other.exists(); assert not (state / 'ALERT.txt').exists(); newest = B.backups(drive, B.record(state))[-1]; assert newest != one
        # restore: refused without the token or with a damaged file, then every row and file matches, then it is closed
        tool('restore', newest, p / 'key/private.pem', dst, ok=False, token='x' * 40); tool('restore', p / 'flip.mtbackup', p / 'key/private.pem', dst, '--sha256', B.file_sha(p / 'flip.mtbackup'), ok=False, token=RESTORE)
        assert not json.loads(get(dst + '/__dump'))['objects'], 'a damaged file sends nothing'
        assert 'all matching' in tool('restore', newest, p / 'key/private.pem', dst, token=RESTORE)
        a, b = (json.loads(get(u + '/__dump')) for u in (src, dst)); assert a['objects'] == b['objects'] and len(a['objects']) == 4
        for name, rows in a['tables'].items(): assert b['tables'][name] == ([] if name == 'account_sessions' else rows), name
        assert 'not_empty' in tool('restore', newest, p / 'key/private.pem', dst, ok=False, token=RESTORE)
        # files this PC did not write never count, are never deleted and are never restored without their fingerprint
        planted = [drive / 'fieldbook-20990101T000000Z.mtbackup', drive / 'fieldbook-20200102T000000Z.mtbackup']
        for f in planted: f.write_bytes(newest.read_bytes())
        assert B.check(state) == newest, 'a planted name is not the newest backup'
        assert 'no record' in tool('verify', planted[0], p / 'key/private.pem', ok=False)
        assert 'no record' in tool('restore', planted[0], p / 'key/private.pem', dst, ok=False, token=RESTORE)
        sha = B.file_sha(planted[0]); assert 'Good' in tool('verify', planted[0], p / 'key/private.pem', '--sha256', sha.upper()); assert 'not the file' in tool('verify', planted[0], p / 'key/private.pem', '--sha256', '0' * 64, ok=False)
        assert 'not the file' in tool('restore', fake / one.name, p / 'key/private.pem', dst, ok=False, token=RESTORE)
        saved = newest.read_bytes(); newest.write_bytes(saved[:-1]); assert 'not the file' in tool('check', ok=False); newest.write_bytes(saved)
        tool('run'); assert all(f.exists() for f in planted)
        # a much smaller database, or a much smaller copy, alerts until it is accepted, and removes nothing
        size = json.loads((state / 'sizes.json').read_text()); (p / 'sizes').write_text(json.dumps(size))
        for which in ('database', 'total'):
            (state / 'sizes.json').write_text(json.dumps({**size, which: size[which] * 3})); before = set(drive.iterdir())
            assert 'half the size' in tool('run', ok=False); assert before <= set(drive.iterdir()) and (state / 'ALERT.txt').exists()
            assert 'half the size' in tool('run', '--if-due', ok=False) and 'half the size' in tool('check', ok=False) and (state / 'ALERT.txt').exists(), 'it does not clear itself'
            assert 'half the size' in tool('run', ok=False), 'the second day does not pass either'
            tool('run', '--accept-smaller'); tool('run'); tool('check'); assert not (state / 'ALERT.txt').exists() and json.loads((state / 'sizes.json').read_text())['total'] < size['total'] * 2
        # two runs in the same second never share a name, even when the second copy is held
        from types import SimpleNamespace
        os.environ['MT_BACKUP_TOKEN'] = TOKEN; fixed = dt.datetime(2026, 12, 3, 13, tzinfo=dt.timezone.utc)
        B.dt = SimpleNamespace(datetime=type('Fixed', (dt.datetime,), {'now': classmethod(lambda cls, tz=None: fixed)}), timedelta=dt.timedelta, timezone=dt.timezone)
        good = B.run(state); bytes_ = good.read_bytes(); before = json.loads((state / 'sizes.json').read_text()); (state / 'sizes.json').write_text(json.dumps({k: v * 3 for k, v in before.items()}))
        try: B.run(state); raise SystemExit('not held')
        except B.Failed as err: assert 'half the size' in str(err)
        assert good.read_bytes() == bytes_ and B.record(state)[good.name] == B.file_sha(good)
        # the held copy of that day never pushes the accepted one out, whichever is newer
        (state / 'sizes.json').write_text(json.dumps(before)); fixed = dt.datetime(2026, 12, 4, 13, tzinfo=dt.timezone.utc); B.run(state); assert good.exists(), 'the accepted copy of the day is kept'
        same = [f for f in B.backups(drive, B.record(state)) if B.taken(f).date() == dt.date(2026, 12, 3)]; assert len(same) == 2, 'the held copy is kept beside it'
        assert not list(drive.glob('fieldbook-*.partial')); B.dt = dt; del os.environ['MT_BACKUP_TOKEN']
        # an alert that cannot be written is still shown, and a locked or recent leftover does not stop a backup
        shown = []; real, B.subprocess.run = B.subprocess.run, lambda *a, **k: shown.append(1); (state / 'ALERT.txt').mkdir()
        B.alert(state, 'x'); B.subprocess.run = real; (state / 'ALERT.txt').rmdir(); assert shown or os.name != 'nt'
        recent = drive / 'fieldbook-20260103T000000Z.partial'; recent.write_bytes(b'x'); tool('run'); assert recent.exists(); recent.unlink()
        blocked = drive / 'fieldbook-20260104T000000Z.partial'; blocked.mkdir(); os.utime(blocked, (1, 1)); tool('run'); blocked.rmdir()
        # retention
        t0 = dt.datetime(2026, 12, 4, 3, tzinfo=dt.timezone.utc); many = [Path(f'fieldbook-{t0 - dt.timedelta(hours=12 * i):%Y%m%dT%H%M%SZ}.mtbackup') for i in range(1000)]; kept = B.keep(many)
        assert max(many) in kept and len({B.taken(x).date() for x in kept}) == len(kept) and len(kept) == 30 + 12 - len({(d.year, d.month) for d in sorted({B.taken(x).date() for x in many})[-30:]}), len(kept)
        old = drive / 'fieldbook-20200101T000000Z.mtbackup'; old.write_bytes(b''); (state / 'sha256.txt').open('a').write('0' * 64 + '  ' + old.name + '\n'); note = drive / 'mine.txt'; note.write_text('x'); 
        extra = [drive / f'fieldbook-2019{m:02}01T000000Z.mtbackup' for m in range(1, 13)]
        for f in extra: f.write_bytes(b''); (state / 'sha256.txt').open('a').write('0' * 64 + '  ' + f.name + '\n')
        for d in range(1, 29):
            f = drive / f'fieldbook-202002{d:02}T000000Z.mtbackup'; f.write_bytes(b''); (state / 'sha256.txt').open('a').write('0' * 64 + '  ' + f.name + '\n')
        tool('run'); assert note.exists() and all(f.exists() for f in planted) and not extra[0].exists(), 'only copies this PC wrote are removed'
    finally: host.kill(); host.wait()
print('PASS backup, damage checks, retry, alerts, retention, restore of every row and file, and restore refusal on a used site')
