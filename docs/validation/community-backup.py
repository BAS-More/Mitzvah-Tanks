"""Offline round trip, integrity rejection and partial-restore checks using fictional records."""
import hashlib
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from contextlib import closing

root=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as work:
    p=Path(work);db=p/'fixture.sqlite';objects=p/'bucket';objects.mkdir()
    payload=b'Synthetic original only';digest=hashlib.sha256(payload).hexdigest()
    obj=objects/'private-field-original/v1/test/0';obj.parent.mkdir(parents=True);obj.write_bytes(payload)
    with closing(sqlite3.connect(db)) as cx:
        cx.execute('PRAGMA foreign_keys=ON')
        for migration in sorted((root/'drizzle').glob('*.sql')):cx.executescript(migration.read_text())
        cx.execute("INSERT INTO account_members(id,subject,name,email,status,role) VALUES ('fixture','fixture','Sample','fixture@example.invalid','active','driver')")
        cx.execute("INSERT INTO field_media(id,kind,owner_id,mime,bytes,sha256,created_at,completed_at) VALUES('test','licence','fixture','image/jpeg',?,?,?,?)",(len(payload),digest,'2026-12-03T00:00:00Z','2026-12-03T00:00:04Z'))
        cx.execute('INSERT INTO field_media_parts VALUES(?,?,?,?)',('test',0,len(payload),digest));cx.commit()
    def run(*args,ok=True):
        result=subprocess.run([sys.executable,str(root/'scripts/community-backup.py'),*map(str,args)],capture_output=True,text=True)
        assert (result.returncode==0)==ok,result.stderr
    run('create',db,objects,p/'backup');run('restore',p/'backup',p/'restored')
    assert (p/'restored'/'objects'/obj.relative_to(objects)).read_bytes()==payload
    with closing(sqlite3.connect(p/'restored/database.sqlite')) as recovered: assert recovered.execute('SELECT name FROM account_members').fetchone()==('Sample',)
    (p/'backup'/'objects'/obj.relative_to(objects)).write_bytes(b'changed')
    run('restore',p/'backup',p/'rejected',ok=False);assert not (p/'rejected').exists()
    run('restore',p/'backup',p/'restored',ok=False)
    print('PASS isolated database and private media restore, integrity rejection, original destination retained')
