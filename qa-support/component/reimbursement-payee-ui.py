"""Another person's payment instructions need the extra check: the prompt appears, the request is repeated once, a cancel changes nothing."""
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
script = (root / 'app/reimbursement-profile.js').read_text(encoding='utf8')
core = (root / 'app/core.js').read_text(encoding='utf8')
def grab(name):
    i = core.index('function ' + name + '(')
    depth = 0
    for j in range(core.index('{', i), len(core)):
        depth += core[j] == '{'
        depth -= core[j] == '}'
        if depth == 0:return core[i:j + 1]
base = 'http://127.0.0.1:16497'
page_html = ('<dialog id="dlg"><h2 tabindex="-1"></h2><p class="dialogStatus" hidden></p><div class="modalBody"></div></dialog><div id="toast"></div><script>'
  + grab('e') + grab('dialog') + grab('toast') + grab('closeDialog')
  + 'let personId="viewer";const opMethodName=m=>m;\n' + script + '</script>')
state = {'profile': 0, 'starts': 0, 'verifies': [], 'urls': [], 'checked': False, 'startFail': [], 'held': [], 'startHeld': []}
def serve(route):
    req = route.request
    path = req.url.removeprefix(base)
    state['urls'].append(path)
    if path == '/':return route.fulfill(content_type='text/html', body=page_html)
    if path == '/api/auth/check/start':
        state['starts'] += 1
        if state.get('holdStart'):return state['startHeld'].append(route)  # answered later, by the test
        if state['startFail']:code, err = state['startFail'].pop(0);return route.fulfill(status=code, json={'error': err})
        return route.fulfill(status=202, json={'sent': True})
    if path == '/api/auth/check/verify':
        state['verifies'].append(req.post_data_json)
        if req.post_data_json['code'] == '999999':return state['held'].append(route)  # answered later, by the test
        if req.post_data_json['code'] == '654321':state['checked'] = True;return route.fulfill(json={'checked': True})
        return route.fulfill(status=401, json={'error': 'wrong_or_expired_code'})
    if path.startswith('/api/reimbursement-profile?'):
        state['profile'] += 1
        if not state['checked']:return route.fulfill(status=403, json={'error': 'check_required'})
        return route.fulfill(json={'details': {'method': 'bank', 'accountName': 'Fixture Name', 'bsb': '000-000', 'account': '12345678'}})
    route.fulfill(status=404, body='')
claim = '{who:"person2",reimbursement:{profileRef:"ref1"}}'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'), headless=True, args=['--no-sandbox', '--disable-gpu'])
    pg = browser.new_context().new_page();pg.set_default_timeout(5000);errors = []
    pg.on('pageerror', lambda err: errors.append(str(err)))
    pg.route(base + '/**', serve);pg.goto(base + '/')
    # 1. the prompt asks for a code, a wrong code is refused, the right one repeats the request once and shows the details
    pg.evaluate('void rbOpenPaymentDetails(' + claim + ')')
    dlg = pg.locator('#dlg');expect(dlg).to_contain_text('Confirm it is you');assert state['profile'] == 1 and state['starts'] == 1
    field = dlg.get_by_label('6-digit code');assert field.get_attribute('autocomplete') == 'one-time-code'
    field.fill('000000');dlg.get_by_role('button', name='Confirm').click();expect(dlg).to_contain_text('wrong or has expired')
    field.fill('654321');dlg.get_by_role('button', name='Confirm').click()
    expect(dlg).to_contain_text('Fixture Name');expect(dlg).to_contain_text('12345678');assert state['profile'] == 2 and len(state['verifies']) == 2
    assert not any('654321' in u or '000000' in u for u in state['urls']), 'a code never goes in a URL'
    assert pg.evaluate('JSON.stringify([localStorage,sessionStorage])').count('654321') == 0
    pg.evaluate('closeDialog()')
    # 2. a cancelled check shows a plain message and does not repeat the request
    state.update(profile=0, starts=0, checked=False)
    pg.evaluate('void rbOpenPaymentDetails(' + claim + ')');expect(dlg).to_contain_text('Confirm it is you')
    dlg.get_by_role('button', name='Cancel').click();expect(pg.locator('#toast')).to_contain_text('extra check was not completed')
    assert state['profile'] == 1 and 'Your verified account cannot access' not in pg.locator('body').inner_text()
    # 3. where the account page guard exists it is used, once
    seen = pg.evaluate('''async()=>{const calls=[];window.accountSignInFetch=async(u,o)=>{calls.push(u);return new Response(JSON.stringify({details:{method:'cash',instructions:'Hand it over'}}),{status:200})};
      await rbOpenPaymentDetails({who:"person2",reimbursement:{profileRef:"ref1"}});return calls}''')
    assert len(seen) == 1 and seen[0].startswith('/api/reimbursement-profile?'), seen
    expect(dlg).to_contain_text('Hand it over')
    pg.evaluate('delete window.accountSignInFetch;closeDialog()')
    # 4. the start of the check answers with an error name: the message follows the name, and with no code sent Confirm is off
    texts = {'sign_in_required': (401, 'Your session ended. Sign in again.'),
             'check_unavailable': (409, 'We could not choose a saved contact to send the code to. Sign out, sign in again and retry.'),
             'email_unavailable': (503, 'Email codes are unavailable right now. Try again later or use your phone.'),
             'whatsapp_unavailable': (503, 'WhatsApp is unavailable. Use email instead.')}
    for name, (code, text) in texts.items():
        state.update(profile=0, starts=0, checked=False, startFail=[(code, name)])
        pg.evaluate('void rbOpenPaymentDetails(' + claim + ')');expect(dlg).to_contain_text('Confirm it is you')
        expect(dlg.locator('[data-rb-check-status]')).to_have_text(text)
        assert dlg.get_by_role('button', name='Confirm').is_disabled(), name + ': no code was sent, so there is nothing to confirm'
        dlg.get_by_role('button', name='Cancel').click();expect(pg.locator('#toast')).to_contain_text('extra check was not completed')
        assert state['profile'] == 1, name
    # 4b. a name the table does not hold (including names every object has) gets the plain message, never a function or a prototype
    for name in ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'contacts_required']:
        state.update(profile=0, starts=0, checked=False, startFail=[(409, name)])
        pg.evaluate('void rbOpenPaymentDetails(' + claim + ')');expect(dlg).to_contain_text('Confirm it is you')
        expect(dlg.locator('[data-rb-check-status]')).to_have_text('Could not send a code. Cancel and try again in a minute.')
        dlg.get_by_role('button', name='Cancel').click();expect(pg.locator('#toast')).to_contain_text('extra check was not completed')
    # 4c. the start fails while a code is being checked: when the check answers (wrong code) Confirm stays off, because no code was sent
    state.update(profile=0, starts=0, checked=False, startFail=[], held=[], startHeld=[], holdStart=True)
    pg.evaluate('void rbOpenPaymentDetails(' + claim + ')');expect(dlg).to_contain_text('Confirm it is you')
    dlg.get_by_label('6-digit code').fill('999999');dlg.get_by_role('button', name='Confirm').click()
    for _ in range(40):
        if state['held'] and state['startHeld']:break
        pg.wait_for_timeout(50)
    assert state['held'] and state['startHeld'], 'both requests are waiting'
    state['startHeld'][0].fulfill(status=503, json={'error': 'whatsapp_unavailable'});expect(dlg.locator('[data-rb-check-status]')).to_have_text('WhatsApp is unavailable. Use email instead.')
    state['held'][0].fulfill(status=401, json={'error': 'wrong_or_expired_code'});pg.wait_for_timeout(300)
    assert dlg.get_by_role('button', name='Confirm').is_disabled(), 'Confirm stays off after a failed start, even when a check answers later'
    state.update(holdStart=False, held=[], startHeld=[])
    dlg.get_by_role('button', name='Cancel').click()
    # 5. a wrong code puts focus back in the field; a code that cannot be checked says why
    state.update(profile=0, starts=0, checked=False, startFail=[])
    pg.evaluate('void rbOpenPaymentDetails(' + claim + ')');expect(dlg).to_contain_text('Confirm it is you')
    field = dlg.get_by_label('6-digit code');field.fill('000000');dlg.get_by_role('button', name='Confirm').click();expect(dlg).to_contain_text('wrong or has expired')
    assert pg.evaluate('document.activeElement.name') == 'code', 'a wrong code returns focus to the field'
    dlg.get_by_role('button', name='Cancel').click()
    # 6. another dialog takes over #dlg while the prompt waits for the answer to Confirm: the request stops waiting,
    #    is not repeated, and the answer arriving later does not close the other dialog
    state.update(profile=0, starts=0, checked=False, startFail=[], held=[])
    pg.evaluate("window.__done=null;void rbOpenPaymentDetails(" + claim + ").then(()=>{window.__done=true})");expect(dlg).to_contain_text('Confirm it is you')
    dlg.get_by_label('6-digit code').fill('999999');dlg.get_by_role('button', name='Confirm').click()
    for _ in range(40):
        if state['held']:break
        pg.wait_for_timeout(50)
    assert state['held'], 'the confirm request reached the server'
    pg.evaluate("dialog('Another dialog','<p>Something else</p>')");expect(dlg).to_contain_text('Another dialog')
    for _ in range(40):
        if pg.evaluate('window.__done'):break
        pg.wait_for_timeout(50)
    assert pg.evaluate('window.__done') is True, 'the request is no longer left waiting for a prompt nobody can see'
    state['held'][0].fulfill(json={'checked': True});pg.wait_for_timeout(300)
    assert pg.evaluate("document.querySelector('#dlg').open") and 'Another dialog' in dlg.inner_text(), 'the other dialog stays open'
    assert state['profile'] == 1, 'the request was not repeated after the prompt was abandoned'
    pg.evaluate('closeDialog()')
    assert not errors, errors
    browser.close()
print('PASS payment instructions: extra-check prompt, wrong code, one repeat, cancel changes nothing, account-page guard used when present, messages by error name, a replaced dialog is left alone')
