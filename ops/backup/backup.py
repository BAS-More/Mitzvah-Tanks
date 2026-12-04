#!/usr/bin/env python3
"""Encrypted backups of the Fieldbook site to a folder (Google Drive for desktop keeps it in Drive), and restore into a new, empty site.

  keygen   make the unlocking key (private.pem, for the password manager) and the public key (a site setting)
  init     save the site address, folder and backup token on this PC (the token is protected by Windows)
  run      fetch one backup; --if-due skips when the newest is under 20 hours old
  check    fail when the newest backup is over 50 hours old
  verify   open a backup with the unlocking key and check every row and file; writes nothing
  restore  put a backup into a new, empty site
run and check need only the standard library; keygen, verify and restore need the cryptography package.
"""
import argparse, base64, ctypes, datetime as dt, getpass, hashlib, http.client, json, os, re, shutil, struct, subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request
from decimal import Decimal
from pathlib import Path

STATE = Path(os.environ.get('LOCALAPPDATA') or Path.home() / '.local' / 'state') / 'MitzvahTankBackup'
NAME = re.compile(r'^fieldbook-(\d{8}T\d{6}Z)\.mtbackup$')
MAGIC = b'MTBACKUP1\n'
HELD = 'the new backup is less than half the size of the last one, so no old copy was removed. If that is right, use run --accept-smaller'
DAILY, MONTHLY, STALE_HOURS, DUE_HOURS = 30, 12, 50, 20


def file_sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


class Failed(Exception):
    pass


def protect(data, undo=False):
    """Windows DPAPI: only this Windows user on this PC can read it back."""
    if os.name != 'nt':
        return data  # elsewhere the file's own permissions protect it
    class Blob(ctypes.Structure):
        _fields_ = [('size', ctypes.c_uint32), ('data', ctypes.POINTER(ctypes.c_char))]
    source, out = Blob(len(data), ctypes.cast(ctypes.create_string_buffer(data, len(data)), ctypes.POINTER(ctypes.c_char))), Blob()
    call = ctypes.windll.crypt32.CryptUnprotectData if undo else ctypes.windll.crypt32.CryptProtectData
    if not call(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(out)):
        raise Failed('Windows could not protect or read the token')
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(out.data, ctypes.c_void_p))


def origin(value):
    url = urllib.parse.urlsplit(value.rstrip('/'))
    local = url.hostname in ('127.0.0.1', 'localhost')
    if url.path or url.query or url.fragment or url.username or not (url.scheme == 'https' or url.scheme == 'http' and local):
        raise Failed('The site address must be https with nothing after the name')
    return value.rstrip('/')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):  # the token must never follow a redirect
        return None


def call(site, path, token, body, headers=None, timeout=180):
    request = urllib.request.Request(site + path, data=body, method='POST', headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'User-Agent': 'mitzvah-tank-backup', **(headers or {})})
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=timeout) as reply:
            return reply.read(), reply.headers
    except urllib.error.HTTPError as err:
        try:
            code = json.loads(err.read(2000)).get('error')
        except Exception:
            code = None
        raise Failed(f'HTTP {err.code} {code or ""}'.strip()) from None
    except (OSError, http.client.HTTPException) as err:
        raise Failed(type(err).__name__) from None


def fetch(site, token, out, deadline, key_id):
    """One whole backup into the open file `out`; returns its chunk count."""
    out.write(MAGIC)
    cursor, run, index = None, None, 0
    while True:
        if time.monotonic() > deadline:  # before Windows stops the task, so that the alert is given
            raise Failed('it took too long')
        data, headers = call(site, '/api/v1/backup', token, json.dumps({'cursor': cursor} if cursor else {}).encode())
        got = headers.get('X-Backup-Run') or ''
        # A sign-in page can answer 200: only a real chunk, in its place, counts.
        if headers.get('Content-Type') != 'application/octet-stream' or not re.fullmatch(r'[0-9a-f-]{36}', got) or headers.get('X-Backup-Index') != str(index) or (run and got != run) or len(data) < 384 + 12 + 16:
            raise Failed('unexpected reply')
        if headers.get('X-Backup-Key') != key_id:
            raise Failed('the site uses another unlocking key')
        run = got
        out.write(run.encode() + struct.pack('>IQ', index, len(data)) + data)
        cursor, index = headers.get('X-Backup-Next'), index + 1
        if not cursor:
            return index


def chunks(path):
    with path.open('rb') as f:
        if f.read(len(MAGIC)) != MAGIC:
            raise Failed('not a backup file')
        while head := f.read(48):
            if len(head) != 48:
                raise Failed('the file is cut short')
            index, size = struct.unpack('>IQ', head[36:])
            data = f.read(size)
            if len(data) != size:
                raise Failed('the file is cut short')
            yield head[:36].decode(), index, data


def record(state):
    """Name to SHA-256 of every copy this PC wrote. It lives outside Drive, so nobody who can write to Drive can change it."""
    try:
        lines = (state / 'sha256.txt').read_text('utf-8').splitlines()
    except FileNotFoundError:
        return {}
    return {name: digest for digest, _, name in (x.partition('  ') for x in lines)}


def held_copies(state):
    """Names of the copies that were held for being much smaller."""
    try:
        return set((state / 'held-copies.txt').read_text('utf-8').splitlines())
    except FileNotFoundError:
        return set()


def reserve(folder, now):
    """A name that no backup and no other run uses. The .partial file is made exclusively and holds the name."""
    for second in range(60):
        target = folder / f'fieldbook-{now + dt.timedelta(seconds=second):%Y%m%dT%H%M%SZ}.mtbackup'
        staged = target.with_suffix('.partial')
        try:
            staged.open('xb').close()
        except FileExistsError:
            continue
        if not target.exists():
            return target, staged
        staged.unlink()
    raise Failed('no free name for the backup')


def backups(folder, known):
    """The copies this PC wrote. Any other file in the folder never counts and is never removed."""
    return sorted(p for p in folder.iterdir() if NAME.match(p.name) and p.name in known) if folder.is_dir() else []


def taken(path):
    return dt.datetime.strptime(NAME.match(path.name)[1], '%Y%m%dT%H%M%SZ').replace(tzinfo=dt.timezone.utc)


def keep(paths):
    """The newest copy of each of the last 30 days that have one, and of each of the last 12 such months."""
    chosen, days, months = set(), {}, {}
    for p in sorted(paths, reverse=True):
        days.setdefault(taken(p).date(), p)
        months.setdefault((taken(p).year, taken(p).month), p)
    chosen.update(list(days.values())[:DAILY], list(months.values())[:MONTHLY])
    return chosen


def config(state):
    try:
        cfg = json.loads((state / 'config.json').read_text('utf-8'))
        token = protect(base64.b64decode(cfg['token']), undo=True).decode()
        return origin(cfg['site']), Path(cfg['folder']), token, cfg['key']
    except (OSError, ValueError, KeyError) as err:
        raise Failed('not set up: run init') from err


def run(state, if_due=False, wait=20, accept_smaller=False):
    site, folder, token, key_id = config(state)
    if not folder.is_dir():
        raise Failed('the backup folder is missing: is Google Drive running?')
    now = dt.datetime.now(dt.timezone.utc)
    have = backups(folder, record(state))
    if if_due and have and dt.timedelta(0) <= now - taken(have[-1]) < dt.timedelta(hours=DUE_HOURS):
        return None
    deadline = time.monotonic() + float(os.environ.get('MT_BACKUP_DEADLINE', 100 * 60))
    for left in folder.glob('fieldbook-*.partial'):  # from a copy that failed; a recent one may be another run's
        try:
            if time.time() - left.stat().st_mtime > 86400:
                left.unlink()
        except OSError:
            pass  # in use, or not a file: it must not stop a backup
    with tempfile.TemporaryDirectory(dir=state) as work:
        part = Path(work) / 'part'
        for attempt in range(4):
            try:
                with part.open('wb') as out:
                    fetch(site, token, out, deadline, key_id)
                break
            except Failed as err:
                # Someone saved a file while it ran: begin again.
                if str(err) != 'HTTP 409 changed' or attempt == 3:
                    raise
                time.sleep(wait)
        digest = file_sha(part)
        target, staged = reserve(folder, now)
        shutil.copyfile(part, staged)
        if file_sha(staged) != digest:
            raise Failed('the copy in the backup folder does not match')
        # A wiped or wrong site must not push the good copies out. The sizes of the last accepted copy are the measure.
        size = {'database': len(next(chunks(part))[2]), 'total': part.stat().st_size}
        sizes, held = state / 'sizes.json', state / 'held.txt'
        last = json.loads(sizes.read_text('utf-8')) if sizes.exists() else {}
        hold = not accept_smaller and any(size[k] < last.get(k, 0) / 2 for k in size)
        # Both are written first, so that a finished copy is never unknown and a held one never counts as accepted.
        if hold:
            held.write_text(target.name, 'utf-8')
            with (state / 'held-copies.txt').open('a', encoding='utf-8') as f:
                f.write(target.name + '\n')
        # Kept outside Drive: a file swapped in Drive will not match.
        with (state / 'sha256.txt').open('a', encoding='utf-8') as f:
            f.write(f'{digest}  {target.name}\n')
        os.replace(staged, target)
    if hold:
        raise Failed(HELD)
    sizes.write_text(json.dumps(size), 'utf-8')
    held.unlink(missing_ok=True)
    have, unsure = set(backups(folder, record(state))), held_copies(state)
    suspect = {p for p in have if p.name in unsure}
    for old in have - keep(have - suspect) - keep(suspect):  # a held copy never stands in for an accepted one
        old.unlink()
    return target


def check(state):
    _, folder, _, _ = config(state)
    if (state / 'held.txt').exists():
        raise Failed(HELD)
    known = record(state)
    have = backups(folder, known)
    if not have:
        raise Failed('there is no backup')
    age = dt.datetime.now(dt.timezone.utc) - taken(have[-1])
    if age > dt.timedelta(hours=STALE_HOURS):
        raise Failed(f'the newest backup is {int(age.total_seconds() // 3600)} hours old')
    if age < dt.timedelta(hours=-1):
        raise Failed('the newest backup is dated in the future: check the clock')
    if file_sha(have[-1]) != known[have[-1].name]:
        raise Failed('the newest backup is not the file this PC saved')
    return have[-1]


def alert(state, message):
    try:
        (state / 'ALERT.txt').write_text(f'{dt.datetime.now():%Y-%m-%d %H:%M} Fieldbook backup: {message}\n', 'utf-8')
    except OSError:
        pass  # a full disk must not stop the notice below
    if os.name == 'nt':
        script = ("Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$n=New-Object System.Windows.Forms.NotifyIcon;$n.Icon=[System.Drawing.SystemIcons]::Warning;"
                  "$n.Visible=$true;$n.ShowBalloonTip(15000,'Fieldbook backup failed',$env:MT_ALERT,'Warning');Start-Sleep 16;$n.Dispose()")
        subprocess.run(['powershell', '-NoProfile', '-Command', script], env={**os.environ, 'MT_ALERT': message}, check=False, capture_output=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


def owner_only(path, flags):
    """Created readable by its owner alone. Windows ignores the mode: there the folder's permissions decide."""
    return os.open(path, flags, 0o600)


def keygen(out):
    from cryptography.hazmat.primitives import serialization as s
    from cryptography.hazmat.primitives.asymmetric import rsa
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    out.mkdir(parents=True, exist_ok=True, mode=0o700)
    private = out / 'private.pem'
    with open(private, 'xb', opener=owner_only) as f:
        f.write(key.private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()))
    public = base64.b64encode(key.public_key().public_bytes(s.Encoding.DER, s.PublicFormat.SubjectPublicKeyInfo)).decode()
    (out / 'public.txt').write_text(public + '\n', 'ascii')
    return private


def opened(path, key_file):
    """Every chunk, decrypted and checked in order: (database, object chunks..., end)."""
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key = serialization.load_pem_private_key(key_file.read_bytes(), None)
    first, count, ended = None, 0, False
    for run_id, index, data in chunks(path):
        first = first or run_id
        if ended or run_id != first or index != count:
            raise Failed('the chunks are out of order')
        try:
            aes = key.decrypt(data[:384], padding.OAEP(padding.MGF1(hashes.SHA256()), hashes.SHA256(), None))
            plain = AESGCM(aes).decrypt(data[384:396], data[396:], f'mtb1|{run_id}|{index}'.encode())
        except (InvalidTag, ValueError):
            raise Failed('a chunk is damaged, or this is the wrong key') from None
        size = struct.unpack('>I', plain[:4])[0]
        head, body = json.loads(plain[4:4 + size]), plain[4 + size:]
        if (index == 0) != (head['kind'] == 'database'):
            raise Failed('the chunks are out of order')
        ended, count = head['kind'] == 'end', count + 1
        yield head, body
    if not ended:
        raise Failed('the backup is not complete')


def js_value(v):
    """One stored value, exactly as JSON.stringify writes it."""
    if isinstance(v, str):  # JSON.stringify escapes a lone surrogate and leaves DEL alone
        return re.sub('[\ud800-\udfff]', lambda m: f'\\u{ord(m[0]):04x}', json.dumps(v, ensure_ascii=False))
    if not isinstance(v, float) and not (isinstance(v, int) and not isinstance(v, bool) and abs(v) > 2 ** 53):
        return json.dumps(v)
    v = float(v)
    if v == 0:
        return '0'
    sign, digits, exponent = Decimal(repr(v)).as_tuple()
    digits = ''.join(map(str, digits)).rstrip('0')
    exponent = Decimal(repr(v)).adjusted()
    if -7 < exponent < 21:
        if exponent < 0:
            text = '0.' + '0' * (-exponent - 1) + digits
        else:
            whole = digits[:exponent + 1].ljust(exponent + 1, '0')
            text = whole + ('.' + digits[exponent + 1:] if digits[exponent + 1:] else '')
    else:
        text = digits[0] + ('.' + digits[1:] if digits[1:] else '') + f'e{exponent:+d}'
    return ('-' if sign else '') + text


def digest_rows(rows):
    text = '[' + ','.join('[' + ','.join(map(js_value, row)) + ']' for row in rows) + ']'
    return hashlib.sha256(text.encode()).hexdigest()


def pieces(head, body):
    """The parts of files in one chunk, each with its own bytes."""
    at = 0
    for item in head['items']:
        yield item, body[at:at + item['length']]
        at += item['length']
    if at != len(body):
        raise Failed('a chunk has the wrong size')


def read_backup(path, key_file, on_object):
    tables, objects, current, total, database_objects = None, 0, None, 0, None
    for head, body in opened(path, key_file):
        if head['kind'] == 'database':
            if head['format'] != 2:
                raise Failed('this backup has another format')
            tables, database_objects = json.loads(body)['tables'], head['objects']
        elif head['kind'] == 'objects':
            for item, part in pieces(head, body):
                if item['offset'] == 0:
                    if current:
                        raise Failed('a file is cut short')
                    current = (item, bytearray())
                elif not current or current[0]['key'] != item['key'] or len(current[1]) != item['offset']:
                    raise Failed('the parts of a file are out of order')
                current[1].extend(part)
                if len(current[1]) >= item['size']:
                    if len(current[1]) != item['size']:
                        raise Failed('a file has the wrong size')
                    on_object(current[0], bytes(current[1]))
                    objects, total, current = objects + 1, total + item['size'], None
        elif head['objects'] != objects or database_objects != objects or current:
            raise Failed('a file is missing')
    return tables, objects, total


def trusted(state, path, sha, work):
    """A private copy of the file, proven to be one this PC wrote or to match the fingerprint given. Anyone with the public
    key could make a file that opens, so an unknown file is refused."""
    want = (sha or record(state).get(path.name) or '').lower()
    if not re.fullmatch('[0-9a-f]{64}', want):
        raise Failed('this PC has no record of this file: give its fingerprint with --sha256')
    copy = Path(work) / 'copy'
    shutil.copyfile(path, copy)  # checked and read from the copy, so it cannot be swapped in between
    if file_sha(copy) != want:
        raise Failed('this is not the file this PC saved')
    return copy


def verify(state, path, key_file, sha=None):
    with tempfile.TemporaryDirectory(dir=state) as work:
        return read_backup(trusted(state, path, sha, work), key_file, lambda head, body: None)


def restore(state, path, key_file, site, token, sha=None):
    site = origin(site)
    with tempfile.TemporaryDirectory(dir=state) as work:
        return send_backup(trusted(state, path, sha, work), key_file, site, token)


def send_backup(path, key_file, site, token):
    read_backup(path, key_file, lambda head, body: None)  # the whole file must be good before anything is sent

    sent = []

    def send(head, body):
        meta = base64.b64encode(json.dumps({k: head[k] for k in ('key', 'httpMetadata', 'customMetadata')}).encode()).decode()
        reply, _ = call(site, '/api/v1/restore/object', token, body, {'Content-Type': 'application/octet-stream', 'X-Restore-Object': meta})
        if json.loads(reply)['sha256'] != hashlib.sha256(body).hexdigest():
            raise Failed('a file did not arrive whole')
        sent.append([head['key'], head['size']])
    tables, objects, _ = read_backup(path, key_file, send)
    reply, _ = call(site, '/api/v1/restore/database', token, json.dumps({'tables': tables, 'objects': sent}).encode())
    got = json.loads(reply)['tables']
    for name, t in tables.items():
        if got.get(name) != {'rows': len(t['rows']), 'sha256': digest_rows(t['rows'])}:
            raise Failed('table ' + name + ' does not match the backup')
    return len(tables), objects


def secret(prompt):
    value = os.environ.get('MT_BACKUP_TOKEN') or getpass.getpass(prompt)
    if not 32 <= len(value) <= 512 or not value.isascii() or not value.isprintable():
        raise Failed('a token is 32 to 512 printable characters')
    return value


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('--state', type=Path, default=STATE)
    sub = a.add_subparsers(dest='do', required=True)
    sub.add_parser('keygen').add_argument('output', type=Path)
    p = sub.add_parser('init'); p.add_argument('site'); p.add_argument('folder', type=Path); p.add_argument('public', type=Path, help='public.txt')
    p = sub.add_parser('run'); p.add_argument('--if-due', action='store_true'); p.add_argument('--accept-smaller', action='store_true')
    sub.add_parser('check')
    p = sub.add_parser('verify'); p.add_argument('backup', type=Path); p.add_argument('key', type=Path); p.add_argument('--sha256')
    p = sub.add_parser('restore'); p.add_argument('backup', type=Path); p.add_argument('key', type=Path); p.add_argument('site'); p.add_argument('--sha256')
    o = a.parse_args()
    try:
        o.state.mkdir(parents=True, exist_ok=True, mode=0o700)
        if o.do == 'keygen':
            print('Made', keygen(o.output), 'Put it in your password manager, then delete the file. Enter public.txt as FIELD_BACKUP_PUBLIC_KEY.')
        elif o.do == 'init':
            site = origin(o.site)
            if not o.folder.is_dir():
                raise Failed('the folder does not exist')
            key_id = hashlib.sha256(base64.b64decode(o.public.read_text('ascii'), validate=False)).hexdigest()
            token = base64.b64encode(protect(secret('FIELD_BACKUP_TOKEN: ').encode())).decode()
            with open(o.state / 'config.json', 'w', encoding='utf-8', opener=owner_only) as f:
                os.chmod(o.state / 'config.json', 0o600)  # one left by an earlier init keeps its old mode
                json.dump({'site': site, 'folder': str(o.folder.resolve()), 'token': token, 'key': key_id}, f)
            print('Saved.')
        elif o.do == 'run':
            made = run(o.state, o.if_due, float(os.environ.get('MT_BACKUP_WAIT', 20)), o.accept_smaller)
            check(o.state)
            (o.state / 'ALERT.txt').unlink(missing_ok=True)
            print('Saved ' + made.name if made else 'Not due yet')
        elif o.do == 'check':
            print('Newest:', check(o.state).name)
        elif o.do == 'verify':
            tables, objects, total = verify(o.state, o.backup, o.key, o.sha256)
            print(f'Good: {len(tables)} tables, {sum(len(t["rows"]) for t in tables.values())} rows, {objects} files, {total} bytes')
        else:
            tables, objects = restore(o.state, o.backup, o.key, o.site, secret('FIELD_RESTORE_TOKEN: '), o.sha256)
            print(f'Restored {tables} tables and {objects} files, all matching. Now remove FIELD_RESTORE_TOKEN from the site.')
    except Exception as err:  # nothing may fail without an alert
        message = str(err) if isinstance(err, Failed) else type(err).__name__
        print('FAILED: ' + message, file=sys.stderr)
        if o.do in ('run', 'check') and not os.environ.get('MT_BACKUP_QUIET'):
            alert(o.state, message)
        elif o.do in ('run', 'check'):
            (o.state / 'ALERT.txt').write_text(message, 'utf-8')
        raise SystemExit(1)


if __name__ == '__main__':
    main()
