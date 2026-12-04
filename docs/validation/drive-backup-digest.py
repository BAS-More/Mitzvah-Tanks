"""The tool's row checksum must equal the Worker's SHA-256 of JSON.stringify(rows), for awkward numbers and text."""
import hashlib, json, subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'ops/backup'))
import backup as B
text = '[[1,-1,0,1.5,0.000001,1.25e-7,123456789012345680000,1e+21,-37.8136,9007199254740991,0.1,5e-324,1.7976931348623157e+308,null,"a\\"\\\\\\n\\u0001\\u007f é שלום 😀 \\u2028 \\ud800"]]'
script = "const c=require('crypto'),r=JSON.stringify(JSON.parse(require('fs').readFileSync(0,'utf8')));console.log(c.createHash('sha256').update(r).digest('hex'))"
want = subprocess.run(['node', '-e', script], input=text.encode(), capture_output=True, check=True).stdout.decode().strip()
assert B.digest_rows(json.loads(text)) == want
print('PASS row checksums match the Worker')
