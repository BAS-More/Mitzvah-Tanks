"""Exercise the real evidence ZIP writer and configured-zone time lookup in Chromium."""
import hashlib
import json
import os
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
original = b'\x00\x00\x00\x18ftypmp42sample-original-video-bytes'
signature = hashlib.sha256(original).hexdigest()
manifest = {'receipts': [{'shift_id': 's1'}], 'originals': [{'id': 'source-clip', 'sha256': signature}]}
fixture = {'corrupt': False}
libs = [(root / path).read_text() for path in ['node_modules/fflate/umd/index.js','app/field-media.js','app/field-custody.js']]
script = '\n'.join(libs + ["""
let fieldCommunityInfo={timeZone:'Australia/Melbourne',locale:'en-AU',name:'Melbourne'};
async function downloadEvidence() {
  const msg=document.getElementById('msg');
  try { await custodyEvidenceZip('s1',msg); } catch(error) { msg.textContent=error.message; }
}
"""])
html = '<button onclick="downloadEvidence()">Export</button><p id="msg"></p><script>' + script.replace('</script', '<\\/script') + '</script>'
base = 'http://127.0.0.1:16593'

def respond(route):
    path = route.request.url.removeprefix(base)
    if path == '/':
        route.fulfill(content_type='text/html',body=html)
    elif path == '/api/field/custody/export?shift=s1':
        route.fulfill(json=manifest)
    elif path == '/api/field/media/source-clip/original':
        route.fulfill(content_type='video/mp4',body=original + (b'x' if fixture['corrupt'] else b''))
    else:
        route.fulfill(status=404)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'), args=['--disable-dev-shm-usage'])
    context = browser.new_context(accept_downloads=True)
    context.route('**/*',respond)
    page = context.new_page()
    page.goto(base)
    with page.expect_download() as handle:
        page.get_by_role('button', name='Export').click()
    download = handle.value
    assert download.suggested_filename == 'custody-transfer-s1.zip'
    with ZipFile(download.path()) as packet:
        assert packet.read('originals/source-clip.mp4') == original
        saved = json.loads(packet.read('custody-evidence.json'))
        assert saved['originals'][0]['sha256'] == signature
    fixture['corrupt'] = True
    page.get_by_role('button', name='Export').click()
    expect(page.locator('#msg')).to_contain_text('did not match')
    examples = [
        ('Australia/Melbourne','2026-04-05T02:15','first','2026-04-04T15:15:00.000Z'),
        ('Australia/Melbourne','2026-04-05T02:15','last','2026-04-04T16:15:00.000Z'),
        ('Australia/Melbourne','2026-04-05T02:15','','invalid'),
        ('Australia/Melbourne','2026-10-04T02:15','','invalid'),
        ('America/New_York','2026-11-01T01:30','first','2026-11-01T05:30:00.000Z'),
        ('America/New_York','2026-11-01T01:30','last','2026-11-01T06:30:00.000Z'),
        ('Asia/Kolkata','2026-12-03T09:00','','2026-12-03T03:30:00.000Z')
    ]
    for zone, value, occurrence, expected in examples:
        result = page.evaluate('''([zone,value,occurrence])=>{
            fieldCommunityInfo.timeZone=zone;
            try { return custodyLocalInstant(value,occurrence); } catch { return 'invalid'; }
        }''',[zone,value,occurrence])
        assert result == expected, (zone,value,occurrence,result)
    browser.close()
print('PASS browser evidence ZIP, exact original bytes, digest mismatch rejection and configured-zone custody lookup')
