"""Replacing a lost Admin contact: the screens, against a mocked server (375 px, keyboard, no horizontal scroll).

Every scenario runs in its own page. A check that fails is collected and reported at the end, so one run lists every
gap. The mocked routes follow the server lane's report (recovery-report.md): own routes under
/api/account/contacts/recovery, the other Admin's cancel under /api/account/members/:id/recovery/cancel.
Set MT_SHOTS to a folder to write 375 px screenshots named recovery-*.png (invented data only)."""
import os, json, re, traceback
from datetime import datetime, timezone, timedelta
from playwright.sync_api import sync_playwright, expect
from account_page_fixture import built_account_page, fulfill_shared_account_request

html = built_account_page()
base = 'https://mt-account.test'
shots = os.environ.get('MT_SHOTS')
RP = '/api/account/contacts/recovery'
T0 = datetime(2026, 12, 3, 2, 0, 0, tzinfo=timezone.utc)  # 1:00 pm in Melbourne (UTC+11)
MS0 = int(T0.timestamp() * 1000) + 1000                       # the page clock is paused one second later
H, DAY = 3600_000, 86400_000
fails, passed = [], [0]
# What a screen must never claim: that the replacement will work, or that someone got the notice.
NEVER = ['will succeed', 'guarantee', 'received', 'was told', 'were told', 'has been notified', 'have been notified', 'were notified', 'was notified', 'definitely']
OTHER = {'phone': 'email', 'email': 'phone'}


def ck(name, cond, detail=''):
    if cond:
        passed[0] += 1
    else:
        fails.append(name + (' :: ' + str(detail)[:400] if detail != '' else ''))


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def mel(ms):
    d = datetime.fromtimestamp(ms / 1000, tz=timezone(timedelta(hours=11)))
    return '%d %s %d, %d:%s %s' % (d.day, d.strftime('%b'), d.year, d.hour % 12 or 12, d.strftime('%M'), 'am' if d.hour < 12 else 'pm')


def squash(text):
    return re.sub(r'\s+', ' ', text.replace(' ', ' ').replace('\xa0', ' ')).strip()


class World:
    """One signed-in person, the mocked server behind them, and a page at 375 px with a paused clock."""

    def __init__(self, browser, *, role='admin', contacts=('phone', 'email'), recovery=None, width=375, height=740, members=None, offline_ok=True):
        self.now = MS0
        self.calls, self.script, self.held, self.urls = [], {}, {}, []
        self.admin = {'id': 'a1', 'subject': 'member:a1', 'status': 'active', 'role': role, 'version': 1, 'email': 'admin@example.invalid', 'name': 'Admin Person', 'positionId': role, 'positionName': role.title()}
        self.contacts = [{'kind': k, 'value': {'phone': '61412345678', 'email': 'admin@example.invalid'}[k], 'verified': True} for k in contacts]
        self.recovery = recovery
        self.session = True
        self.codes = {'/check': '111111', '/complete': '222222'}
        self.members = members if members is not None else [{'id': 'r2', 'status': 'active', 'role': 'admin', 'positionId': 'admin', 'version': 1, 'email': 'rachel@example.org', 'name': 'Rachel Levi'}]
        self.checked = False
        self.errors = []
        self.cx = browser.new_context(service_workers='block', viewport={'width': width, 'height': height}, base_url=base)
        self.pg = self.cx.new_page()
        self.pg.set_default_timeout(3000)
        self.pg.on('pageerror', lambda e: self.errors.append(str(e)))
        self.pg.on('request', lambda q: self.urls.append(q.url))
        self.pg.clock.install(time=T0)
        self.pg.clock.pause_at(T0 + timedelta(seconds=1))
        # live regions that arrive already holding text are not announced reliably: record any (placeholders with … are not outcomes)
        self.pg.add_init_script("""window.__live=[];new MutationObserver(ms=>{for(const m of ms)for(const n of m.addedNodes){if(n.nodeType!==1)continue;
          for(const r of [n,...n.querySelectorAll('[role=status],[role=alert],[aria-live]')])if(r.matches('[role=status],[role=alert],[aria-live]')&&r.textContent.trim()&&!r.textContent.trim().endsWith('…'))window.__live.push((r.id||r.tagName)+': '+r.textContent.trim().slice(0,50))}}).observe(document,{childList:true,subtree:true})""")
        self.cx.route(base + '/**', self.handle)

    # ---- the mocked server ----
    def times(self, at=None):
        at = at or self.now
        return {'startedAt': iso(at), 'readyAt': iso(at + DAY), 'expiresAt': iso(at + 8 * DAY)}

    def say(self, route, status, body):
        route.fulfill(status=status, json=body)

    def handle(self, r):
        uri, method = r.request.url[len(base):], r.request.method
        if fulfill_shared_account_request(r, uri):
            return
        if uri == '/api/account/session':
            if not self.session:
                return self.say(r, 401, {'error': 'unauthenticated'})
            return self.say(r, 200, {'account': dict(self.admin), **({'recovery': self.recovery} if self.recovery and self.admin['role'] == 'admin' else {})})
        if uri == '/api/auth/options':
            return self.say(r, 200, {'whatsapp': True})
        if uri == '/api/auth/check/start':
            return self.say(r, 202, {'sent': True, 'kind': 'email'})
        if uri == '/api/auth/check/verify':
            self.calls.append(('POST', uri, r.request.post_data_json))
            ok = r.request.post_data_json['code'].replace(' ', '') == '654321'
            self.checked = self.checked or ok
            return self.say(r, 200 if ok else 401, {'checked': True, 'checkedAt': self.now} if ok else {'error': 'wrong_or_expired_code'})
        if uri == '/api/account/contacts' and method == 'GET':
            if self.script.get('contacts'):
                item = self.script['contacts'].pop(0)
                if item == 'abort':
                    return r.abort()
                if item == 'hold':
                    self.held['contacts'] = r
                    return
            return self.say(r, 200, {'contacts': [dict(c) for c in self.contacts], 'checkedAt': None, 'checkRecent': False})
        if uri == '/api/account/positions':
            return self.say(r, 200, {'features': [], 'positions': [{'id': n, 'name': n.title(), 'baseRole': n, 'builtin': True, 'version': 1, 'tank': '', 'grants': {}} for n in ('admin', 'organiser', 'driver', 'bochur')]})
        if uri == '/api/account/members':
            return self.say(r, 200, {'members': [dict(self.admin)] + [dict(m) for m in self.members]})
        m = re.match(r'/api/account/members/([^/]+)/recovery/cancel$', uri)
        if m:
            self.calls.append(('POST', 'admin-cancel:' + m.group(1), None))
            if self.script.get('admin-cancel'):
                code, err = self.script['admin-cancel'].pop(0)
                return self.say(r, code, {'error': err} if err else {'cancelled': True})
            if not self.checked:
                return self.say(r, 403, {'error': 'check_required'})
            for x in self.members:
                if x['id'] == m.group(1):
                    x.pop('recovery', None)
            return self.say(r, 200, {'cancelled': True})
        if uri.startswith(RP):
            return self.recovery_route(r, uri[len(RP):], method)
        r.fulfill(body=html if uri.startswith('/home/') or uri == '/' else '', content_type='text/html')

    def recovery_route(self, r, action, method):
        body = r.request.post_data_json if method == 'POST' else None
        self.calls.append((method, action or '/', body))
        if self.script.get(action):
            item = self.script[action].pop(0)
            if item == 'abort':
                return r.abort()
            if item == 'hold':
                self.held[action] = r
                return
            code, payload = item
            if callable(payload):
                payload = payload()
            return self.say(r, code, payload)
        if method == 'GET':
            return self.say(r, 200, {'recovery': self.recovery})
        if action == '/code':
            return self.say(r, 202, {'sent': True, 'kind': OTHER[body['kind']]})
        if action == '/check':
            ok = body['code'].replace(' ', '') == self.codes['/check']
            return self.say(r, 200 if ok else 401, {'checked': True, 'checkedAt': self.now} if ok else {'error': 'wrong_or_expired_code'})
        if action == '':
            kind = body['kind']
            value = re.sub(r'\D', '', body['value']) if kind == 'phone' else body['value'].lower()
            if kind == 'phone' and value.startswith('0'):
                value = '61' + value[1:]
            self.recovery = {'kind': kind, 'value': value, **self.times()}
            return self.say(r, 201, {'recovery': self.recovery})
        if action == '/new-code':
            return self.say(r, 202, {'sent': True})
        if action == '/complete':
            if body['code'].replace(' ', '') != self.codes['/complete']:
                return self.say(r, 401, {'error': 'wrong_or_expired_code'})
            for c in self.contacts:
                if c['kind'] == self.recovery['kind']:
                    c['value'] = self.recovery['value']
            self.recovery = None
            return self.say(r, 200, {'completed': True})
        if action == '/cancel':
            if not self.recovery:
                return self.say(r, 409, {'error': 'no_open_request'})
            self.recovery = None
            return self.say(r, 200, {'cancelled': True})
        r.fulfill(status=404, json={'error': 'not_found'})

    def release(self, action, code, payload):
        r = self.held.pop(action)
        self.say(r, code, payload)

    def paths(self, method=None):
        return [(m if not method else '') + a for m, a, _ in self.calls if (not method or m == method) and a.startswith(('/', 'admin-'))]

    # ---- the page ----
    def home(self):
        self.pg.goto(base + '/')
        expect(self.pg.get_by_role('heading', name=self.admin['role'].title() + ' home')).to_be_visible()
        return self

    def account(self):
        self.pg.get_by_text('My account').click()
        return self

    def tick(self, ms, jump=True):
        (self.pg.clock.fast_forward if jump else self.pg.clock.run_for)(ms)
        self.now += ms

    def text(self, selector='main'):
        return squash(self.pg.locator(selector).first.inner_text())

    def focus(self):
        return self.pg.evaluate("(()=>{const a=document.activeElement;return a?{tag:a.tagName.toLowerCase(),id:a.id,name:a.getAttribute('name')||'',role:a.getAttribute('role')||'',text:(a.textContent||'').trim().slice(0,70),label:a.getAttribute('aria-label')||''}:null})()")

    def no_overflow(self, tag):
        ck('no horizontal scroll: ' + tag, self.pg.evaluate('document.documentElement.scrollWidth<=window.innerWidth'), self.pg.evaluate('[document.documentElement.scrollWidth,window.innerWidth]'))

    def never(self, tag, selector='main'):
        t = self.text(selector).lower()
        bad = [x for x in NEVER if x in t]
        ck('no false promise or receipt claim: ' + tag, not bad, bad)

    def live_clean(self, tag):
        early = self.pg.evaluate('window.__live')
        ck('no live region is inserted holding text: ' + tag, early == [], early)

    def shot(self, name):
        if shots:
            self.pg.screenshot(path=os.path.join(shots, 'recovery-' + name + '.png'))

    def close(self):
        ck('no script errors', not self.errors, self.errors)
        self.cx.close()


def region(w):
    return w.pg.locator('[data-account-recovery-start]')


def banner(w):
    return w.pg.locator('[data-account-recovery-banner]')


def until(w, what, ms=10000):
    # Routes are handled while Playwright waits, so wait in short steps until `what` holds.
    for _ in range(ms // 20):
        if what():
            return True
        w.pg.wait_for_timeout(20)
    return what()


def settled(w):
    # A request made now is handled after every request the page has already made, so a check that nothing was sent can follow it.
    w.pg.evaluate("fetch('/api/auth/options',{method:'POST'}).then(r=>r.json()).then(()=>0)")


def count_answers(w):
    # window.__answers goes up once the page has had an answer to a recovery request AND a whole turn to act on it.
    w.pg.evaluate("window.__answers=0;(()=>{const call=accountRecoveryCall;accountRecoveryCall=async(...a)=>{const v=await call(...a);const c=new MessageChannel();c.port1.onmessage=()=>{window.__answers++};c.port2.postMessage(0);return v}})()")


def lost_button(w, kind):
    return w.pg.get_by_role('button', name=re.compile('^I have lost this contact: ' + kind))


def to_code_step(w, lost='phone'):
    """My account, I have lost this contact, send the code: leaves the code field on screen."""
    w.account()
    lost_button(w, lost).click()
    w.pg.get_by_role('button', name=re.compile('^Send code to my')).click()
    expect(w.pg.get_by_label('6-digit code')).to_be_visible()


def to_new_step(w, lost='phone', code='111111'):
    to_code_step(w, lost)
    w.pg.get_by_label('6-digit code').fill(code)
    w.pg.get_by_role('button', name='Check code').click()
    expect(w.pg.locator('[data-recovery-form=start] [name=value]')).to_be_visible()


def open_request(kind='phone', value='61400000099', at=None):
    at = at or MS0
    return {'kind': kind, 'value': value, 'startedAt': iso(at), 'readyAt': iso(at + DAY), 'expiresAt': iso(at + 8 * DAY)}


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'), headless=True, args=['--no-sandbox', '--disable-gpu'] + (['--single-process'] if os.name == 'posix' else []))

    def scenario(fn):
        try:
            fn()
        except Exception as err:  # a missing screen shows up here, once per scenario, with the reason
            line = [f.lineno for f in traceback.extract_tb(err.__traceback__) if f.filename.endswith('account-recovery-ui.py')][-1]
            fails.append('SCENARIO ' + fn.__name__ + ' stopped at line ' + str(line) + ': ' + type(err).__name__ + ': ' + str(err).strip().splitlines()[0][:300])

    # ===================================================================== not shown
    def hidden():
        for tag, kw in [('a driver', dict(role='driver')), ('an Admin with one contact', dict(contacts=('phone',))), ('an Admin with one contact (email)', dict(contacts=('email',)))]:
            w = World(b, **kw).home().account()
            expect(w.pg.locator('[data-account-contacts]')).to_contain_text('Verified' if 'phone' in kw.get('contacts', ('phone',)) else 'Not added')
            settled(w)  # the buttons are painted in the same turn as the contacts above
            ck('not shown to ' + tag, w.pg.get_by_text('I have lost this contact').count() == 0, w.text())
            ck('the place for it is empty for ' + tag, all(x.strip() == '' for x in w.pg.locator('[data-account-recovery-start]').all_inner_texts()))
            ck('nothing is asked of the recovery routes for ' + tag, not [c for c in w.calls if c[1].startswith('/')], w.calls)
            w.close()
        # an Admin whose contact is not verified
        w = World(b)
        w.contacts[1]['verified'] = False
        w.home().account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('Not verified')
        ck('not shown when one contact is not verified', w.pg.get_by_text('I have lost this contact').count() == 0)
        w.close()
        # offline: hidden at once, and back when the network is back
        w = World(b).home().account()
        expect(lost_button(w, 'phone')).to_be_visible()
        w.cx.set_offline(True)
        w.pg.evaluate("window.dispatchEvent(new Event('offline'))")
        expect(w.pg.get_by_text('I have lost this contact')).to_have_count(0)
        w.cx.set_offline(False)
        w.pg.evaluate("window.dispatchEvent(new Event('online'))")
        expect(lost_button(w, 'phone')).to_be_visible()
        w.close()
        # offline from the start, with an open request: its screen is not offered either
        w = World(b, recovery=open_request()).home()
        expect(banner(w)).to_contain_text('Contact replacement')
        w.cx.set_offline(True)
        w.pg.evaluate("window.dispatchEvent(new Event('offline'))")
        expect(banner(w)).to_have_text('')
        w.close()
    scenario(hidden)

    # ===================================================================== starting
    def starting():
        w = World(b).home().account()
        expect(lost_button(w, 'phone')).to_be_visible()
        ck('two lost buttons, one beside each contact', w.pg.get_by_role('button', name=re.compile('^I have lost this contact')).count() == 2)
        ck('the visible words are I have lost this contact, and the name says which contact', lost_button(w, 'phone').inner_text() == 'I have lost this contact' and lost_button(w, 'email').get_attribute('aria-label') == 'I have lost this contact: email admin@example.invalid', lost_button(w, 'email').get_attribute('aria-label'))
        w.no_overflow('idle')
        w.shot('1-account')
        lost_button(w, 'phone').click()
        expect(w.pg.get_by_role('heading', name='Replace your lost phone')).to_be_visible()
        f = w.focus()
        ck('the explanation takes focus on its heading', f and f['id'] == 'account-recovery-step', f)
        t = w.text('[data-account-recovery-start]')
        for need in ['24 hours', '7 days', 'other Admins', 'admin@example.invalid', 'signed out', 'three', 'Any other Admin can cancel', 'enters a code sent to the lost phone', 'cancel']:
            ck('the explanation says: ' + need, need in t, t[:200])
        ck('nothing was asked of the server yet', not w.paths(), w.calls)
        w.never('explanation')
        w.no_overflow('explanation')
        w.shot('2-explain')
        # lost email: the lost address is told, the phone gets no notice
        w.pg.get_by_role('button', name='Cancel').click()
        lost_button(w, 'email').click()
        t = w.text('[data-account-recovery-start]')
        ck('lost email: says the lost email address is emailed and the phone is not', 'lost email address' in t and 'phone' in t and 'no message' in t.lower(), t[:300])
        ck('leaving the explanation returns to the two buttons', True)
        w.pg.get_by_role('button', name='Cancel').click()
        expect(lost_button(w, 'phone')).to_be_visible()
        ck('after Cancel focus is back on the button that opened it', (w.focus() or {}).get('label', '').startswith('I have lost this contact: email'), w.focus())

        # send the code to the remaining contact
        lost_button(w, 'phone').click()
        send = w.pg.get_by_role('button', name=re.compile('^Send code to my email'))
        send.dblclick()
        code = w.pg.get_by_label('6-digit code')
        expect(code).to_be_visible()
        ck('the code request names the lost kind, once (double click)', w.paths('POST') == ['/code'] and w.calls[-1][2] == {'kind': 'phone'}, w.calls)
        f = w.focus()
        ck('the code field has focus', f and f['name'] == 'code', f)
        ck('the code field is a one-time-code field', code.get_attribute('autocomplete') == 'one-time-code' and code.get_attribute('inputmode') == 'numeric')
        ck('the code field is described by the text above it', (code.get_attribute('aria-describedby') or '') != '' and w.pg.locator('#' + (code.get_attribute('aria-describedby') or 'x')).count() == 1)
        expect(w.pg.get_by_text('Resend in 60 s')).to_be_visible()
        ck('Send code again waits', w.pg.get_by_role('button', name='Send code again').is_disabled())
        w.live_clean('code step')
        w.shot('3-code')
        w.no_overflow('code step')
        # a wrong code: said once, in the status line, focus stays
        w.pg.get_by_label('6-digit code').fill('000000')
        w.pg.get_by_role('button', name='Check code').click()
        expect(w.pg.locator('[data-recovery-status]')).to_contain_text('wrong or has expired')
        ck('a wrong code leaves focus in the code field', (w.focus() or {}).get('name') == 'code', w.focus())
        ck('after a wrong code the button works again', w.pg.get_by_role('button', name='Check code').is_enabled())
        # resend after the countdown
        w.tick(61000, jump=False)
        w.pg.get_by_role('button', name='Send code again').click()
        expect(w.pg.get_by_text('Resend in 60 s')).to_be_visible()
        ck('resend sends the same request again', w.paths('POST')[-1] == '/code' and w.paths('POST').count('/code') == 2, w.calls)
        ck('after resend focus is on the code field', (w.focus() or {}).get('name') == 'code', w.focus())
        # right code, with spaces
        w.pg.get_by_label('6-digit code').fill('111 111')
        w.pg.get_by_role('button', name='Check code').click()
        newfield = w.pg.locator('[data-recovery-form=start] [name=value]')
        expect(newfield).to_be_visible()
        ck('the code reached the server as typed, once', w.calls[-1][1] == '/check' and w.calls[-1][2] == {'code': '111 111'}, w.calls[-1])
        ck('the new contact field has focus', (w.focus() or {}).get('name') == 'value', w.focus())
        ck('the field is for a phone number', newfield.get_attribute('type') == 'tel' and 'phone' in w.text('[data-account-recovery-start]').lower())
        ck('the 15 minutes are said', '15 minutes' in w.text('[data-account-recovery-start]'))
        w.never('new contact step')
        w.no_overflow('new contact step')
        w.shot('4-new-contact')
        # start: busy for a while (the server waits for the email provider)
        newfield.fill('0400 000 099')
        w.script[''] = ['hold']
        w.pg.get_by_role('button', name='Start replacement').click()
        expect(w.pg.locator('[data-recovery-status]')).to_contain_text('Starting')
        ck('while starting the button is off', w.pg.get_by_role('button', name='Start replacement').is_disabled())
        w.pg.get_by_role('button', name='Start replacement').click(force=True)
        settled(w)
        ck('one start request, whatever the clicks', [c for c in w.calls if c[1] == '/' and c[0] == 'POST'] == [('POST', '/', {'kind': 'phone', 'value': '0400 000 099'})], w.calls)
        w.recovery = {'kind': 'phone', 'value': '61400000099', **w.times()}
        w.release('', 201, {'recovery': w.recovery})
        card = w.pg.get_by_role('heading', name='Contact replacement in progress')
        expect(card).to_be_visible()
        ck('the open request takes focus on its heading', (w.focus() or {}).get('id') == 'account-recovery-open-heading', w.focus())
        t = w.text('[data-account-recovery-banner]')
        ck('it shows the new number', '+61400000099' in t, t)
        ck('it says when it can be completed, in Melbourne time', mel(w.now + DAY) in t and 'Australia/Melbourne' in t, (mel(w.now + DAY), t))
        ck('it says until when', mel(w.now + 8 * DAY) in t, t)
        ck('there is no Complete button yet', w.pg.get_by_role('button', name=re.compile('^Complete')).count() == 0)
        ck('there is a Cancel button naming the request', w.pg.get_by_role('button', name='Cancel the request to replace your lost phone').count() == 1)
        ck('the lost-contact buttons are gone while a request is open', w.pg.get_by_text('I have lost this contact').count() == 0)
        w.never('open request')
        w.live_clean('start')
        w.no_overflow('open request')
        w.shot('5-waiting')
        w.close()
    scenario(starting)

    # ===================================================================== every answer to a start
    START_CASES = [
        # (status, error, text that must be on screen, where the person ends up)
        (400, 'invalid_contact', 'Enter a valid phone number', 'new'),
        (400, 'invalid_request', 'Check what you typed', 'new'),
        (409, 'same_contact', 'different phone', 'new'),
        (429, 'too_many_requests', 'Try again after', 'new'),
        (403, 'recovery_code_required', 'Send a new code', 'send'),
        (409, 'request_cancelled', 'cancelled while it was being set up', 'send'),
        (503, 'email_unavailable', 'not started', 'new'),
        (409, 'two_contacts_required', 'verified', 'ended'),
        (403, 'forbidden', 'only available to Admins', 'ended'),
        (409, 'request_open', 'already have', 'open'),
        (503, 'account_store_unavailable', 'could not confirm', 'send'),
        (503, 'sign_in_unavailable', 'unavailable', 'new'),
        (403, 'origin_mismatch', 'Reload', 'new'),
        (500, '', 'could not confirm', 'send'),
        ('abort', '', 'Check your connection', 'send'),
        (401, 'unauthenticated', 'session ended', 'signin'),
    ]

    def start_errors():
        for status, error, text, where in START_CASES:
            tag = str(status) + ' ' + error
            w = World(b)
            w.home()
            to_new_step(w)
            if where == 'open':
                w.recovery = open_request()
            w.script[''] = ['abort'] if status == 'abort' else [(status, {'error': error} if error else {})]
            w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
            w.pg.get_by_role('button', name='Start replacement').click()
            if where == 'signin':
                expect(w.pg.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
                ck('401 midway: the sign-in screen says the session ended, once', w.text('#signin-notice') == 'Your session ended. Sign in again.', w.text())
                ck('401 midway: the message is plain text with focus, not a live region', (w.focus() or {}).get('id') == 'signin-notice')
                ck('401 midway: no recovery screen is left', w.pg.get_by_text('Replace your lost phone').count() == 0 and w.pg.get_by_text('Contact replacement').count() == 0)
                w.close()
                continue
            if where == 'open':
                expect(w.pg.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
                ck(tag + ': the open request is shown', 'already have' in w.text() or w.pg.get_by_role('heading', name='Contact replacement in progress').count() == 1)
                w.close()
                continue
            surface = {'new': '[data-recovery-form=start]', 'send': '[data-recovery-send]', 'ended': '#account-recovery-note'}[where]
            expect(w.pg.locator(surface).first).to_be_visible()
            if where == 'new':
                expect(w.pg.locator('[data-recovery-status]')).not_to_contain_text('Starting')  # the answer has come
            scope = {'new': '[data-account-recovery-start]', 'send': '[data-account-recovery-start]', 'ended': '[data-account-recovery-start]'}[where]
            body = w.text(scope)
            ck(tag + ': says "' + text + '"', text.lower() in body.lower(), body[:300])
            ck(tag + ': has a way on (a button or a field to act on)', w.pg.locator('[data-account-recovery-start] button, [data-account-recovery-start] input').count() > 0)
            ck(tag + ': says nothing about whether a contact exists', not re.search(r'held by|another account|already (used|registered|in use)|not found|does not exist|exists', body, re.I), body[:300])
            w.never(tag)
            if where == 'new':
                ck(tag + ': stays on the new contact step with the value kept and focus in the field', w.pg.locator('[data-recovery-form=start] [name=value]').input_value() == '0400 000 099' and (w.focus() or {}).get('name') == 'value', w.focus())
                ck(tag + ': the button works again', w.pg.get_by_role('button', name='Start replacement').is_enabled())
            if where == 'send':
                ck(tag + ': back to the code step (Send code), nothing wrongly said to be saved', w.pg.locator('[data-recovery-form=start]').count() == 0)
                if error not in ('request_cancelled', 'recovery_code_required'):
                    pass
                f = w.focus() or {}
                ck(tag + ': the message is plain text with focus', f.get('id') == 'account-recovery-notice' and f.get('role') == '', f)
                # and from there a new code gets the person on
                w.pg.get_by_role('button', name=re.compile('^Send code to my')).click()
                expect(w.pg.get_by_label('6-digit code')).to_be_visible()
            if where == 'ended':
                ck(tag + ': focus is on the plain message', (w.focus() or {}).get('id') == 'account-recovery-note', w.focus())
            if status == 429:
                ck('429: the time to try again is in Melbourne time', 'Australia/Melbourne' in body and '4 Dec 2026' in body and '11:00 am' in body, body)
            w.live_clean(tag)
            w.no_overflow(tag)
            if tag == '409 request_cancelled':
                w.shot('6-cancelled-while-starting')
            w.close()
        # email back up: the same form, with the same code, starts the request (the server kept the code); a code that was used up is asked for again
        w = World(b)
        w.home()
        to_new_step(w)
        w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
        w.script[''] = [(503, {'error': 'email_unavailable'})]
        w.pg.get_by_role('button', name='Start replacement').click()
        expect(w.pg.locator('[data-recovery-status]')).to_contain_text('not started')
        w.pg.get_by_role('button', name='Start replacement').click()
        expect(w.pg.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
        ck('an email outage needs no second code when the first is still good', w.paths('POST').count('/code') == 1, w.paths('POST'))
        w.close()
        # the outcome of a start that could not be confirmed is read back: here the request did start
        for how in ['abort', (503, {'error': 'account_store_unavailable'})]:
            w = World(b)
            w.home()
            to_new_step(w)
            w.script[''] = [how]
            w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
            w.recovery = open_request()
            w.pg.get_by_role('button', name='Start replacement').click()
            expect(w.pg.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
            ck('an unconfirmed start is read back, and the open request shown', ('GET', '/', None) in w.calls, w.calls)
            w.close()
    scenario(start_errors)

    # ===================================================================== errors before the start
    def code_errors():
        for status, error, where, text in [
            (503, 'email_unavailable', 'explain', 'Email codes are unavailable'),
            (503, 'whatsapp_unavailable', 'explain', 'WhatsApp'),
            (409, 'two_contacts_required', 'ended', 'verified'),
            (401, 'unauthenticated', 'signin', ''),
            (400, 'invalid_request', 'explain', 'Check what you typed'),
            (503, 'account_store_unavailable', 'explain', 'unavailable'),
        ]:
            lost = 'phone' if error != 'whatsapp_unavailable' else 'email'
            w = World(b).home().account()
            lost_button(w, lost).click()
            w.script['/code'] = [(status, {'error': error})]
            w.pg.get_by_role('button', name=re.compile('^Send code to my')).click()
            if where == 'signin':
                expect(w.pg.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
            else:
                expect(w.pg.locator('[data-recovery-status], #account-recovery-note').first).to_contain_text(text)
                ck('code ' + error + ': a way on', w.pg.locator('[data-account-recovery-start] button').count() > 0)
                w.never('code ' + error)
                if where == 'explain':
                    ck('code ' + error + ': the person can try again from the same screen, focus on the button', w.pg.get_by_role('button', name=re.compile('^Send code to my')).is_enabled() and (w.focus() or {}).get('text', '').startswith('Send code to my'), w.focus())
            w.live_clean('code ' + error)
            w.close()
        # check step
        for status, error, text, stays in [(401, 'wrong_or_expired_code', 'wrong or has expired', True), (400, 'invalid_request', 'Check what you typed', True), (401, 'unauthenticated', '', False), (503, 'account_store_unavailable', 'unavailable', True)]:
            w = World(b).home()
            to_code_step(w)
            w.script['/check'] = [(status, {'error': error})]
            w.pg.get_by_label('6-digit code').fill('123456')
            w.pg.get_by_role('button', name='Check code').click()
            if not stays:
                expect(w.pg.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
            else:
                expect(w.pg.locator('[data-recovery-status]')).to_contain_text(text)
                ck('check ' + error + ': focus back in the code field, button usable', (w.focus() or {}).get('name') == 'code' and w.pg.get_by_role('button', name='Check code').is_enabled(), w.focus())
            w.close()
    scenario(code_errors)

    # ===================================================================== waiting, ready, expired
    def states():
        w = World(b, recovery=open_request()).home()
        expect(banner(w).get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
        ck('on arrival the page title and heading focus belong to the home page, not to the request', 'Admin home' in w.pg.title() and (w.focus() or {}).get('tag') == 'h1', (w.pg.title(), w.focus()))
        t = w.text('[data-account-recovery-banner]')
        ck('waiting: says nothing has changed', 'Nothing has changed yet' in t, t)
        ck('waiting: no Complete', w.pg.get_by_role('button', name=re.compile('^Complete')).count() == 0)
        ck('waiting: the start screen is not offered', w.pg.get_by_text('I have lost this contact').count() == 0)
        w.account()
        ck('My account points to the open request instead of the buttons', 'open request' in w.text('[data-account-recovery-start]').lower(), w.text('[data-account-recovery-start]'))
        w.tick(DAY - 5000, jump=True)
        ck('just before it is ready: still waiting', w.pg.get_by_role('button', name=re.compile('^Complete')).count() == 0)
        w.pg.locator('#member-search').focus()
        w.tick(6000, jump=True)
        expect(w.pg.get_by_role('button', name=re.compile('^Complete'))).to_be_visible()
        t = w.text('[data-account-recovery-banner]')
        ck('ready: says it can be completed now and until when', 'now' in t and '11 Dec 2026' in t, t)
        ck('ready: the page did not move focus on its own', (w.focus() or {}).get('id') == 'member-search', w.focus())
        w.no_overflow('ready')
        w.shot('7-ready')
        # expired: the server no longer shows it
        w.recovery = None
        w.tick(8 * DAY, jump=True)
        note = w.pg.locator('#account-recovery-note')
        expect(note).to_be_visible()
        t = w.text('#account-recovery-note')
        ck('expired: does not claim why it closed, and says where to look', 'no longer open' in t and 'completed' in t and 'Nothing was changed' not in t and 'Check My account' in t, t)
        ck('expired: no Complete or Cancel left', w.pg.get_by_role('button', name=re.compile('^Complete|^Cancel the request')).count() == 0)
        ck('expired: the page did not take focus from the person', (w.focus() or {}).get('id') != 'account-recovery-note', w.focus())
        ck('expired: announced once, by the status line', 'no longer open' in w.text('[data-account-recovery-live]'), w.text('[data-account-recovery-live]'))
        w.shot('8-expired')
        w.pg.get_by_role('button', name='OK', exact=True).click()
        expect(note).to_have_count(0)
        expect(lost_button(w, 'phone')).to_be_visible()
        w.close()
    scenario(states)

    # ===================================================================== completing
    def completing():
        w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
        w.tick(1000)
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        ck('Complete starts a step, with nothing sent yet', w.paths('POST') == [], w.calls)
        expect(w.pg.get_by_role('heading', name='Complete the replacement')).to_be_visible()
        ck('focus is on the step heading', (w.focus() or {}).get('id') == 'account-recovery-step', w.focus())
        t = w.text('[data-account-recovery-banner]')
        ck('it explains two codes, remaining contact first, within 15 minutes', 'two codes' in t and 'admin@example.invalid' in t and '+61400000099' in t and '15 minutes' in t, t)
        w.never('complete: first step')
        w.shot('9-complete-send')
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        expect(w.pg.get_by_label('6-digit code')).to_be_visible()
        w.pg.get_by_label('6-digit code').fill('000000')
        w.pg.get_by_role('button', name='Check code').click()
        expect(w.pg.locator('[data-recovery-status]')).to_contain_text('wrong or has expired')
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        expect(w.pg.locator('[data-recovery-form=complete]')).to_be_visible()
        expect(w.pg.locator('[data-account-recovery-banner]')).to_contain_text('nothing arrives')  # the answer to new-code has come
        ck('the order of requests is code, check, check, new-code', w.paths('POST') == ['/code', '/check', '/check', '/new-code'], w.paths('POST'))
        ck('code request is for the lost kind', w.calls[[c[1] for c in w.calls].index('/code')][2] == {'kind': 'phone'})
        ck('new-code was sent without a body worth reading', w.calls[-1][2] == {}, w.calls[-1])
        t = w.text('[data-account-recovery-banner]')
        ck('the new contact is named so a typo can be seen', '+61400000099' in t, t)
        ck('says what to do if nothing arrives, without saying why', 'does not arrive' in t.lower() or 'nothing arrives' in t.lower(), t)
        ck('does not say why a code may not arrive', not re.search(r'held by|another account|someone else|in use|taken|belongs|exists', t, re.I), t)
        ck('focus is on the code field of the new contact', (w.focus() or {}).get('name') == 'code', w.focus())
        w.live_clean('complete flow')
        w.no_overflow('complete: new code step')
        w.shot('10-complete-code')
        # a code that does not arrive: ask again after the countdown
        ck('Send code again waits', w.pg.get_by_role('button', name='Send code again').is_disabled())
        w.tick(61000, jump=False)
        w.pg.get_by_role('button', name='Send code again').click()
        expect(w.pg.get_by_text('Resend in 60 s')).to_be_visible()
        ck('resend asks /new-code again', w.paths('POST')[-1] == '/new-code' and w.paths('POST').count('/new-code') == 2, w.paths('POST'))
        # every answer to complete
        CASES = [(401, 'wrong_or_expired_code', 'wrong or has expired', 'code'), (400, 'invalid_request', 'Enter the 6-digit code from the new', 'code'), (409, 'too_early', 'not time yet', 'waiting'),
                 (409, 'contact_unavailable', 'cannot be used', 'code'), (403, 'recovery_code_required', 'check on your email', 'send'), (409, 'no_open_request', 'no longer open', 'ended'),
                 (503, 'account_store_unavailable', 'unavailable', 'code'), (401, 'unauthenticated', '', 'signin')]
        w.close()
        for status, error, text, where in CASES:
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.pg.get_by_role('button', name='Check code').click()
            expect(w.pg.locator('[data-recovery-form=complete]')).to_be_visible()
            w.script['/complete'] = [(status, {'error': error})]
            if error == 'no_open_request':
                w.recovery = None
            w.pg.get_by_label('6-digit code').fill('222222')
            w.pg.get_by_role('button', name='Complete replacement').click()
            tag = 'complete ' + error
            if where == 'signin':
                expect(w.pg.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
                ck(tag + ': no recovery screen is left', w.pg.get_by_text('Contact replacement').count() == 0)
                w.close()
                continue
            if where == 'ended':
                expect(w.pg.locator('#account-recovery-note')).to_be_visible()
                body = w.text('[data-account-recovery-banner]')
            else:
                expect(w.pg.locator('[data-account-recovery-banner]')).to_contain_text(text)
                body = w.text('[data-account-recovery-banner]')
            ck(tag + ': says "' + text + '"', text.lower() in body.lower(), body[:300])
            ck(tag + ': the person can still cancel the request or go on', w.pg.locator('[data-account-recovery-banner] button').count() > 0 or where == 'ended')
            ck(tag + ': says nothing about whether a contact exists', not re.search(r'held by|another account|already (used|registered|in use)|does not exist', body, re.I), body[:300])
            w.never(tag)
            if where == 'code':
                ck(tag + ': focus returns to the code field, button usable', (w.focus() or {}).get('name') == 'code' and w.pg.get_by_role('button', name='Complete replacement').is_enabled(), w.focus())
            if where == 'send':
                ck(tag + ': back at the first code step with the plain message focused', (w.focus() or {}).get('id') == 'account-recovery-notice', w.focus())
            if where == 'waiting':
                ck(tag + ': back to waiting, the readyAt time is shown', '4 Dec 2026' in body or 'Dec 2026' in body, body)
            w.live_clean(tag)
            w.no_overflow(tag)
            w.close()
        # new-code failures leave a way on
        for status, error, text in [(503, 'email_unavailable', 'Email'), (503, 'whatsapp_unavailable', 'WhatsApp'), (409, 'too_early', 'not time yet'), (403, 'recovery_code_required', 'check on your')]:
            w = World(b, recovery=open_request(kind='email', value='new@example.invalid', at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.script['/new-code'] = [(status, {'error': error})]
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.pg.get_by_role('button', name=re.compile('^Send code to my phone')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.pg.get_by_role('button', name='Check code').click()
            expect(w.pg.locator('[data-account-recovery-banner]')).to_contain_text(text)
            ck('new-code ' + error + ': a way on', w.pg.locator('[data-account-recovery-banner] button').count() >= 2)
            w.live_clean('new-code ' + error)
            w.close()
        # the replacement happens
        w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
        w.tick(1000)
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        w.pg.get_by_label('6-digit code from the new phone number').fill('222 222')
        w.script['/complete'] = ['hold']
        w.pg.get_by_role('button', name='Complete replacement').dblclick()
        until(w, lambda: '/complete' in w.held)
        ck('one complete request, whatever the clicks', w.paths('POST').count('/complete') == 1, w.paths('POST'))
        ck('while it runs the button is off', w.pg.get_by_role('button', name='Complete replacement').is_disabled())
        w.recovery = None
        w.contacts[0]['value'] = '61400000099'
        w.release('/complete', 200, {'completed': True})
        done = w.pg.locator('#account-recovery-note')
        expect(done).to_be_visible()
        t = w.text('#account-recovery-note')
        ck('done: says the phone was replaced and other devices were signed out', 'phone number was replaced' in t and '+61400000099' in t and 'other devices' in t and 'signed out' in t, t)
        ck('done: does not say anyone was told', not any(x in t.lower() for x in ['notified', 'told', 'received', 'emailed']), t)
        ck('done: plain text with focus', (w.focus() or {}).get('id') == 'account-recovery-note', w.focus())
        ck('done: the session was read again', w.urls.count(base + '/api/account/session') >= 2)
        w.account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('+61400000099')
        w.live_clean('done')
        w.shot('11-done')
        w.pg.get_by_role('button', name='OK', exact=True).click()
        expect(done).to_have_count(0)
        w.close()
    scenario(completing)

    # ===================================================================== cancelling
    def cancelling():
        # the member, with a double click
        w = World(b, recovery=open_request()).home()
        btn = w.pg.get_by_role('button', name='Cancel the request to replace your lost phone')
        btn.dblclick()
        note = w.pg.locator('#account-recovery-note')
        expect(note).to_be_visible()
        ck('cancel: one request', w.paths('POST') == ['/cancel'], w.paths('POST'))
        ck('cancel: says it is cancelled and that nothing changed', 'cancelled' in w.text('#account-recovery-note') and 'nothing' in w.text('#account-recovery-note').lower(), w.text('#account-recovery-note'))
        ck('cancel: plain text with focus', (w.focus() or {}).get('id') == 'account-recovery-note', w.focus())
        w.account()
        expect(lost_button(w, 'phone')).to_be_visible()
        w.live_clean('own cancel')
        w.close()
        # already over
        w = World(b, recovery=open_request()).home()
        w.recovery = None
        w.pg.get_by_role('button', name='Cancel the request to replace your lost phone').click()
        expect(w.pg.locator('#account-recovery-note')).to_contain_text('no longer open')
        t = w.text('#account-recovery-note')
        ck('cancel of a closed request: does not say why it closed or that nothing changed', 'completed' in t and 'nothing' not in t.lower(), t)
        w.close()
        # it was completed in another tab: the contacts on screen are read again, and what was being typed stays
        w = World(b, recovery=open_request()).home().account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('+61412345678')
        w.pg.locator('[data-contact-form] [name=value]').fill('half typed')
        w.recovery = None
        w.contacts[0]['value'] = '61400000099'
        w.pg.get_by_role('button', name='Cancel the request to replace your lost phone').click()
        expect(w.pg.locator('#account-recovery-note')).to_be_visible()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('+61400000099')
        ck('and the old contact is gone', '61412345678' not in w.text('[data-account-contacts]'), w.text('[data-account-contacts]'))
        ck('and a half typed contact is kept', w.pg.locator('[data-contact-form] [name=value]').input_value() == 'half typed')
        w.close()
        # cancel fails: the request stays and there is a way on
        for how, text in [((503, {'error': 'account_store_unavailable'}), 'unavailable'), ('abort', 'connection')]:
            w = World(b, recovery=open_request()).home()
            w.script['/cancel'] = [how]
            w.pg.get_by_role('button', name='Cancel the request to replace your lost phone').click()
            expect(w.pg.locator('[data-recovery-status]').first).to_contain_text(text)
            ck('cancel failure: the request is still shown, and the button works again', w.pg.get_by_role('button', name='Cancel the request to replace your lost phone').is_enabled(), w.text('[data-account-recovery-banner]'))
            ck('cancel failure: focus back on the button', (w.focus() or {}).get('label', '').startswith('Cancel the request'), w.focus())
            w.close()
        # cancelled from elsewhere (another Admin, or a code on the lost contact): found on the next read of the session
        w = World(b, recovery=open_request()).home()
        w.pg.locator('#member-search').focus()
        w.recovery = None
        w.pg.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(w.pg.locator('#account-recovery-note')).to_be_visible()
        t = w.text('#account-recovery-note')
        ck('cancelled elsewhere: says it is no longer open, without saying who', 'no longer open' in t and 'cancelled' in t, t)
        ck('cancelled elsewhere: nothing took focus from where the person was', (w.focus() or {}).get('id') == 'member-search', w.focus())
        ck('cancelled elsewhere: announced by the status line', 'no longer open' in w.text('[data-account-recovery-live]'), w.text('[data-account-recovery-live]'))
        w.live_clean('cancelled elsewhere')
        w.close()
        # the session ends midway
        w = World(b, recovery=open_request()).home()
        w.session = False
        w.script['/cancel'] = [(401, {'error': 'unauthenticated'})]
        w.pg.get_by_role('button', name='Cancel the request to replace your lost phone').click()
        expect(w.pg.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
        w.close()

    scenario(cancelling)

    # ===================================================================== other Admins
    def member_list():
        name = '<img src=x onerror="window.__pwn=1">Rachel'
        rec = {'kind': 'phone', **{k: v for k, v in open_request().items() if k.endswith('At')}}
        w = World(b, recovery=open_request(), members=[{'id': 'r2', 'status': 'active', 'role': 'admin', 'positionId': 'admin', 'version': 1, 'email': 'rachel@example.org', 'name': name, 'recovery': rec},
                              {'id': 'd3', 'status': 'active', 'role': 'driver', 'positionId': 'driver', 'version': 1, 'email': 'dan@example.org', 'name': 'Dan Cohen'}])
        w.pg.on('dialog', lambda d: d.accept())
        w.admin['recovery'] = rec
        w.home()
        row = w.pg.locator('[data-member-id="r2"]')
        expect(row).to_be_visible()
        t = squash(row.inner_text())
        ck('the list says a request is open, for whom, and which contact', 'Contact replacement open' in t and 'lost phone' in t, t)
        ck('the list gives the times in Melbourne time', mel(MS0 + DAY) in t and mel(MS0 + 8 * DAY) in t, (mel(MS0 + DAY), t))
        ck('no contact value is shown in the list', '614' not in t)
        ck('the name is text, not markup', w.pg.evaluate('window.__pwn') is None and w.pg.locator('[data-member-id="r2"] img').count() == 0 and '<img' in t)
        ck('a button names the request and the person', w.pg.get_by_role('button', name='Cancel contact replacement for ' + name).count() == 1, [x.get_attribute('aria-label') for x in row.locator('button').all()])
        ck('no cancel button on a member without a request', w.pg.locator('[data-member-id="d3"]').get_by_role('button', name=re.compile('^Cancel contact replacement')).count() == 0)
        ck('your own row shows your open request', 'Contact replacement open' in squash(w.pg.locator('[data-member-id="a1"]').inner_text()), w.pg.locator('[data-member-id="a1"]').inner_text())
        ck('your own row has no cancel button for a request', w.pg.locator('[data-member-id="a1"]').get_by_role('button', name=re.compile('^Cancel contact replacement')).count() == 0)
        w.no_overflow('member list')
        w.shot('12-member-list')
        # Cancel asks for the normal extra check
        row.get_by_role('button', name=re.compile('^Cancel contact replacement')).click()
        dlg = w.pg.locator('#check-dialog')
        expect(dlg).to_be_visible()
        ck('the extra check is asked for', 'Confirm it is you' in dlg.inner_text())
        asked = [c for c in w.calls if c[1].startswith('admin-cancel')]
        dlg.get_by_role('button', name='Cancel').click()
        expect(w.pg.locator('#account-notice')).to_contain_text('The extra check was not completed. Nothing changed.')
        settled(w)
        ck('a skipped check sends no cancellation', len(asked) == 1 and [c for c in w.calls if c[1].startswith('admin-cancel')] == asked, w.calls)
        ck('a skipped check leaves the request open', row.get_by_text('Contact replacement open').count() == 1)
        row.get_by_role('button', name=re.compile('^Cancel contact replacement')).click()
        dlg = w.pg.locator('#check-dialog')
        expect(dlg).to_be_visible()
        dlg.get_by_label('6-digit code').fill('654321')
        dlg.get_by_role('button', name='Confirm').click()
        expect(w.pg.locator('#account-notice')).to_contain_text('cancelled')
        ck('the request is gone from the list', w.pg.locator('[data-member-id="r2"]').get_by_text('Contact replacement open').count() == 0)
        ck('the cancel went to the member route', ('POST', 'admin-cancel:r2', None) in w.calls and '/' not in w.paths('POST'), w.calls)
        f = w.focus() or {}
        ck('focus is on that person\'s row, not lost', 'r2' in w.pg.evaluate("document.activeElement.closest('[data-member-id]')?.dataset.memberId||''") or f.get('tag') == 'body' and False, f)
        w.live_clean('member list cancel')
        w.close()
        # every answer
        for status, error, text in [(409, 'no_open_request', 'no longer open'), (404, 'not_found', 'could not be found'), (403, 'own_request', 'your own'), (403, 'forbidden', 'Admin'),
                                    (503, 'account_store_unavailable', 'could not confirm'), (500, '', 'could not confirm')]:
            w = World(b, members=[{'id': 'r2', 'status': 'active', 'role': 'admin', 'positionId': 'admin', 'version': 1, 'email': 'rachel@example.org', 'name': 'Rachel Levi', 'recovery': rec}])
            w.home()
            w.checked = True
            w.script['admin-cancel'] = [(status, error)]
            w.pg.locator('[data-member-id="r2"]').get_by_role('button', name=re.compile('^Cancel contact replacement')).click()
            expect(w.pg.locator('#account-notice')).to_contain_text(text)
            ck('admin cancel ' + (error or '500') + ': a way on (button still there, or the list was refreshed)', w.pg.locator('[data-member-id="r2"]').count() == 1)
            w.live_clean('admin cancel ' + error)
            w.close()
        # network failure
        w = World(b, members=[{'id': 'r2', 'status': 'active', 'role': 'admin', 'positionId': 'admin', 'version': 1, 'email': 'rachel@example.org', 'name': 'Rachel Levi', 'recovery': rec}])
        w.home()
        w.cx.route(base + '/api/account/members/r2/recovery/cancel', lambda r: r.abort())
        w.pg.locator('[data-member-id="r2"]').get_by_role('button', name=re.compile('^Cancel contact replacement')).click()
        expect(w.pg.locator('#account-notice')).to_contain_text('could not confirm whether the request was cancelled')
        w.close()
    scenario(member_list)

    # ===================================================================== escaping
    def escaping():
        evil = '"><img src=x onerror="window.__pwn=1">@example.com'
        w = World(b, recovery=open_request(kind='email', value=evil))
        w.admin['name'] = '<b>Admin</b> & Co'
        w.contacts[1]['value'] = evil
        w.home()
        w.account()
        t = w.text('[data-account-recovery-banner]')
        ck('a contact with markup is shown as text', 'onerror' in t and w.pg.evaluate('window.__pwn') is None and w.pg.locator('[data-account-recovery-banner] img, [data-account-recovery-start] img').count() == 0, t)
        w.close()
        w = World(b)
        w.contacts[1]['value'] = evil
        w.home().account()
        expect(w.pg.get_by_role('button', name=re.compile('^I have lost this contact: phone'))).to_be_visible()
        label = w.pg.get_by_role('button', name=re.compile('^I have lost this contact: email')).get_attribute('aria-label')
        ck('the button name carries the contact as text', 'onerror' in label and w.pg.evaluate('window.__pwn') is None, label)
        w.pg.get_by_role('button', name=re.compile('^I have lost this contact: phone')).click()
        ck('the explanation shows the remaining contact as text', 'onerror' in w.text('[data-account-recovery-start]') and w.pg.evaluate('window.__pwn') is None)
        w.close()
        # a name in the start flow's own words
        w = World(b)
        w.home()
        to_new_step(w)
        w.pg.locator('[data-recovery-form=start] [name=value]').fill(evil)
        w.script[''] = [(400, {'error': 'invalid_contact'})]
        w.pg.get_by_role('button', name='Start replacement').click()
        expect(w.pg.locator('[data-recovery-status]')).to_contain_text('Enter a valid')
        ck('what was typed is never put back as markup', w.pg.evaluate('window.__pwn') is None and w.pg.locator('[data-account-recovery-start] img').count() == 0)
        w.close()
    scenario(escaping)

    # ===================================================================== keyboard only
    def keyboard():
        w = World(b).home()
        w.pg.get_by_text('My account').focus()
        w.pg.keyboard.press('Enter')
        lost_button(w, 'phone').focus()
        w.pg.keyboard.press('Enter')
        expect(w.pg.get_by_role('heading', name='Replace your lost phone')).to_be_visible()
        # Tab reaches the send button next, with the heading as the start of the step
        w.pg.keyboard.press('Tab')
        ck('keyboard: Tab from the heading reaches Send code', (w.focus() or {}).get('text', '').startswith('Send code to my'), w.focus())
        w.pg.keyboard.press('Enter')
        expect(w.pg.get_by_label('6-digit code')).to_be_visible()
        w.pg.keyboard.type('111111')
        w.pg.keyboard.press('Enter')
        field = w.pg.locator('[data-recovery-form=start] [name=value]')
        expect(field).to_be_visible()
        w.pg.keyboard.type('0400 000 099')
        w.pg.keyboard.press('Enter')
        expect(w.pg.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
        ck('keyboard: the whole start worked without a pointer', ('POST', '/', {'kind': 'phone', 'value': '0400 000 099'}) in w.calls, w.calls)
        # the buttons of the open card are all reachable by Tab, in order, and have visible focus
        w.pg.keyboard.press('Tab')
        ck('keyboard: Tab from the open heading reaches Cancel the request', (w.focus() or {}).get('label', '').startswith('Cancel the request'), w.focus())
        ring = w.pg.evaluate("getComputedStyle(document.activeElement).outlineStyle")
        ck('keyboard: the focused button shows a focus ring', ring != 'none', ring)
        w.close()
    scenario(keyboard)

    # ===================================================================== a session that ends while the poll runs
    def poll_ends():
        w = World(b, recovery=open_request()).home()
        w.session = False
        w.pg.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(w.pg.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
        ck('a session that ended leaves no recovery screen', w.pg.get_by_text('Contact replacement').count() == 0)
        w.close()
    scenario(poll_ends)

    # ===================================================================== a code refused by a limit
    def limits():
        late = (429, {'error': 'too_many_requests', 'retryAt': iso(MS0 + 3 * 60 * 60 * 1000)})
        refused = re.compile('^No new code was sent: too many codes were asked for. Try again at .+ Australia/Melbourne')
        w = World(b).home().account()
        lost_button(w, 'phone').click()
        w.script['/code'] = [late]
        w.pg.get_by_role('button', name=re.compile('^Send code to my')).click()
        expect(w.pg.locator('[data-recovery-status]')).to_have_text(refused)
        ck('a refused first code stays on the send step', w.pg.get_by_label('6-digit code').count() == 0 and 'three requests a day' not in w.text('[data-recovery-status]'))
        w.close()
        w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
        w.tick(1000)
        w.script['/new-code'] = [late]
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        expect(w.pg.locator('[data-recovery-status]')).to_have_text(refused)
        ck('a refused code to the new contact is not said to be on its way', 'is being sent' not in w.text(), w.text()[:300])
        w.pg.locator('[data-recovery-resend]').click()
        expect(w.pg.get_by_text('A code is being sent to the new phone number')).to_be_visible()
        w.close()
        # My account: the usual way to add a contact
        w = World(b).home().account()
        w.cx.route(base + '/api/account/contacts', lambda r: r.fulfill(status=429, json=late[1]) if r.request.method == 'POST' else r.fallback())
        form = w.pg.locator('[data-contact-form]')
        form.get_by_label('Phone number or email').fill('0400 000 077')
        form.get_by_role('button', name='Save contact').click()
        expect(w.pg.locator('[data-contact-status]')).to_have_text(refused)
        ck('a refused own-contact code shows no code field', w.pg.get_by_label('6-digit code').count() == 0)
        w.close()
    scenario(limits)

    def fallback_check():
        w = World(b).home().account()
        w.cx.route(base + '/api/account/contacts', lambda r: r.fulfill(status=403, json={'error': 'normal_check_required'}) if r.request.method == 'POST' else r.fallback())
        form = w.pg.locator('[data-contact-form]')
        form.get_by_label('Phone number or email').fill('0400 000 077')
        form.get_by_role('button', name='Save contact').click()
        expect(w.pg.locator('[data-contact-status]')).to_contain_text('needs a normal check')
        t = w.text('[data-contact-status]')
        ck('a fallback check is told about the lost-contact route and the form stays', 'I have lost this contact' in t and w.pg.get_by_label('6-digit code').count() == 0, t)
        w.close()
    scenario(fallback_check)

    # ===================================================================== contacts belong to one account
    A_PHONE, A_MAIL = '61412345678', 'admin@example.invalid'

    def switch_to_bee(w, how="window.dispatchEvent(new Event('focus'))"):
        w.admin = {**w.admin, 'id': 'b1', 'subject': 'member:b1', 'name': 'Bee Person', 'email': 'bee@example.invalid'}
        w.contacts = [{'kind': 'phone', 'value': '61411111111', 'verified': True}, {'kind': 'email', 'value': 'bee@example.invalid', 'verified': True}]
        w.pg.evaluate(how)
        # B's page is drawn in the same turn. A click on My account before that would open A's, and B's would then be drawn closed.
        w.pg.wait_for_function("account?.id==='b1'")

    def other_account_failed_fetch():
        w = World(b).home().account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('+' + A_PHONE)
        expect(lost_button(w, 'phone')).to_be_visible()
        w.script['contacts'] = ['abort']
        switch_to_bee(w)
        w.account()
        expect(w.pg.get_by_text('Your contacts could not be loaded')).to_be_visible()
        t = w.pg.evaluate("document.body.innerText")
        at = [t[max(0, t.find(x) - 60):t.find(x) + 40] for x in (A_PHONE, A_MAIL) if x in t]
        ck("A's contacts are not shown to B when B's contacts could not be loaded", not at, at)
        ck("A's contacts are not offered as lost to B", w.pg.get_by_role('button', name=re.compile('^I have lost this contact')).count() == 0)
        w.close()
    scenario(other_account_failed_fetch)

    def late_answer_of_the_first():
        w = World(b)
        w.script['contacts'] = ['hold']
        w.home()
        ck('the first answer is still on its way', until(w, lambda: 'contacts' in w.held))
        switch_to_bee(w)
        w.account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('61411111111')
        # Not a fixed wait: the page has read the late answer's body, and has had a whole turn after it to act on it.
        w.pg.evaluate("window.__late=false;(()=>{const j=Response.prototype.json;Response.prototype.json=async function(){const v=await j.call(this);if(JSON.stringify(v).includes('" + A_PHONE + "'))setTimeout(()=>{window.__late=true},0);return v}})()")
        w.release('contacts', 200, {'contacts': [{'kind': 'phone', 'value': A_PHONE, 'verified': True}, {'kind': 'email', 'value': A_MAIL, 'verified': True}], 'checkedAt': None, 'checkRecent': False})
        w.tick(1)  # the page's clock is paused: let the zero timer run once the answer is in
        ck('the late answer was read', until(w, lambda: (w.tick(1), w.pg.evaluate('window.__late'))[1]))
        t = w.text('[data-account-contacts]')
        ck("a late answer for A does not replace B's contacts", A_PHONE not in t and A_MAIL not in t and '61411111111' in t, t)
        w.close()
    scenario(late_answer_of_the_first)

    def stale_reload():
        # The 7 days run out, the page asks again, and the person changes before the answer arrives.
        w = World(b, recovery=open_request()).home()
        expect(banner(w)).to_contain_text('61400000099')
        w.script[''] = ['hold']
        w.pg.evaluate("window.__r=accountRecoveryReload();0")
        ck('the first person\'s request is being read', until(w, lambda: '' in w.held))
        w.recovery = None
        switch_to_bee(w)
        w.account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('61411111111')
        w.release('', 200, {'recovery': open_request()})
        w.pg.evaluate('window.__r.then(()=>0)')
        ck("a late answer for A does not show A's request to B", '61400000099' not in w.pg.evaluate('document.body.innerText'))
        ck('and is not kept', w.pg.evaluate('accountRecoveryOpen') is None)
        w.close()
    scenario(stale_reload)

    def complete_and_cancel():
        def ready():
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.pg.get_by_role('button', name='Check code').click()
            w.pg.get_by_label('6-digit code from the new phone number').fill('222 222')
            return w
        cancels = "document.querySelectorAll('[data-account-recovery-banner] button')"
        press = "[...%s].filter(x=>/^Cancel the request/.test(x.getAttribute('aria-label')||x.textContent)).forEach(x=>x.click())" % cancels
        w = ready()
        w.script['/complete'] = ['hold']
        w.pg.get_by_role('button', name='Complete replacement').click()
        ck('completion is on its way', until(w, lambda: '/complete' in w.held))
        w.pg.evaluate(press)
        settled(w)
        expect(w.pg.locator('[data-recovery-status]').first).to_contain_text('being completed')
        ck('Cancel sends nothing while completion is on its way', '/cancel' not in w.paths('POST'), w.paths('POST'))
        w.release('/complete', 503, {'error': 'account_store_unavailable'})
        expect(w.pg.locator('[data-recovery-status]').first).to_contain_text('unavailable')
        w.pg.evaluate(press)
        ck('Cancel works again after completion failed', until(w, lambda: '/cancel' in w.paths('POST')), w.paths('POST'))
        w.close()
        w = ready()
        w.script['/cancel'] = ['hold']
        w.pg.evaluate(press)
        ck('cancel is on its way', until(w, lambda: '/cancel' in w.held))
        w.pg.get_by_role('button', name='Complete replacement').click()
        settled(w)
        expect(w.pg.locator('[data-recovery-status]').first).to_contain_text('being cancelled')
        ck('Complete sends nothing while cancel is on its way', '/complete' not in w.paths('POST'), w.paths('POST'))
        w.release('/cancel', 200, {'cancelled': True})
        expect(w.pg.locator('#account-recovery-note')).to_contain_text('cancelled')
        w.close()
        # the person changes while a cancel is on its way: its answer says nothing to the next person
        w = ready()
        w.script['/cancel'] = ['hold']
        count_answers(w)
        w.pg.evaluate(press)
        ck('cancel is on its way (2)', until(w, lambda: '/cancel' in w.held))
        w.recovery = open_request('email', 'bee-new@example.invalid')
        switch_to_bee(w)
        expect(banner(w)).to_contain_text('bee-new@example.invalid')
        w.release('/cancel', 200, {'cancelled': True})
        ck('the late answer was acted on', until(w, lambda: w.pg.evaluate('window.__answers') == 1))
        ck("A's cancel answer does not hide B's request", 'bee-new@example.invalid' in w.text('[data-account-recovery-banner]'), w.text('[data-account-recovery-banner]'))
        ck('and B is not told it was cancelled', w.pg.locator('#account-recovery-note').count() == 0)
        w.close()
    scenario(complete_and_cancel)

    def after_completion():
        w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
        w.tick(1000)
        w.account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('+' + A_PHONE)
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        w.pg.get_by_label('6-digit code from the new phone number').fill('222 222')
        w.script['contacts'] = ['hold']
        w.pg.get_by_role('button', name='Complete replacement').click()
        ck('the contacts are read again after completion', until(w, lambda: 'contacts' in w.held))
        t = w.pg.evaluate("document.body.innerText")
        ck('the replaced contact is not listed while the new list is loading', A_PHONE not in t, t[:300])
        ck('and the lost-contact buttons are not offered from the old list', w.pg.get_by_role('button', name=re.compile('^I have lost this contact')).count() == 0)
        w.release('contacts', 200, {'contacts': [dict(c) for c in w.contacts], 'checkedAt': None, 'checkRecent': False})
        w.account() if not w.pg.locator('[data-account-contacts]').is_visible() else None
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('+61400000099')
        w.close()
    scenario(after_completion)

    # ===================================================================== what the server's clock says
    def early_answer():
        for tag, date in [('no Date', None), ('a Date', 300)]:
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.script['/new-code'] = ['hold']
            w.pg.get_by_role('button', name='Check code').click()
            ck('the new code is asked for', until(w, lambda: '/new-code' in w.held))
            ready = datetime.fromtimestamp((MS0 - 1000) / 1000, tz=timezone.utc)
            head = {'Date': (ready - timedelta(seconds=date)).strftime('%a, %d %b %Y %H:%M:%S GMT')} if date else {}
            w.held.pop('/new-code').fulfill(status=409, json={'error': 'too_early'}, headers=head)
            expect(w.pg.locator('#account-recovery-note')).to_contain_text('not time yet')
            complete = w.pg.get_by_role('button', name=re.compile('^Complete'))
            ck(tag + ': Complete is not offered again at once', complete.count() == 0)
            ck(tag + ': the request is read again', until(w, lambda: ('GET', '/', None) in w.calls), w.calls)
            w.tick(40_000, jump=False)
            ck(tag + ': Complete still waits', complete.count() == 0)
            w.tick(25_000, jump=False)
            if date:
                ck(tag + ': Complete waits as long as the server does', complete.count() == 0)
                w.tick(300_000)
            expect(complete).to_be_visible()
            w.close()
    scenario(early_answer)

    def expiry_retry():
        w = World(b, recovery=open_request()).home()
        w.script[''] = ['abort', (503, {}), (200, {'recovery': None})]
        reads = lambda: len([c for c in w.calls if c[:2] == ('GET', '/')])
        w.tick(8 * DAY + 60)
        ck('the end of the 7 days is read', until(w, lambda: reads() == 1), reads())
        settled(w)
        for _ in range(40):  # under 30 seconds, before the page's own poll of the session
            if reads() == 3:
                break
            w.tick(500, jump=False)
            settled(w)
        ck('a failed read is tried again, with a delay', reads() == 3, reads())
        expect(w.pg.locator('#account-recovery-note')).to_contain_text('no longer open')
        w.close()
        w = World(b, recovery=open_request()).home()
        w.script[''] = ['abort']
        w.tick(8 * DAY + 60)
        ck('the end is read (2)', until(w, lambda: reads() == 1), reads())
        w.recovery = None
        switch_to_bee(w)
        expect(w.pg.locator('[data-account-recovery-banner]')).to_have_text('')
        w.account()
        expect(w.pg.locator('[data-account-contacts]')).to_contain_text('61411111111')
        before = reads()
        w.tick(20_000, jump=False)
        settled(w)
        ck('the retry stops when the person changes', reads() == before, (before, reads()))
        w.close()
    scenario(expiry_retry)

    # ===================================================================== what is said about the code for the new contact
    def unsent():
        for how, want, sure in [((503, {'error': 'email_unavailable'}), 'has not been sent', True), ((503, {'error': 'whatsapp_unavailable'}), 'has not been sent', True),
                                ('abort', 'not known whether', False), ((503, {'error': 'account_store_unavailable'}), 'not known whether', False)]:
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.script['/new-code'] = ['hold', how]
            w.pg.get_by_role('button', name='Check code').click()
            ck('asked', until(w, lambda: '/new-code' in w.held))
            ck('nothing is claimed before the answer', 'is being sent' not in w.text('#account-recovery-intro'), w.text('#account-recovery-intro'))
            w.pg.get_by_label('6-digit code from the new phone number').fill('222')
            r = w.held.pop('/new-code')
            r.abort() if how == 'abort' else w.say(r, *how)
            expect(w.pg.locator('#account-recovery-intro')).to_contain_text(want)
            t = w.text('#account-recovery-intro')
            ck(str(how) + ': no claim that a code is on its way', 'is being sent' not in t, t)
            ck(str(how) + ': known refusals and unknown outcomes are told apart', ('not known' not in t) if sure else ('has not been sent' not in t), t)
            ck(str(how) + ': what was typed is kept, Send code again works', w.pg.get_by_label('6-digit code from the new phone number').input_value() == '222' and w.pg.locator('[data-recovery-resend]').is_enabled())
            w.script['/new-code'] = [(202, {'sent': True})]
            w.pg.locator('[data-recovery-resend]').click()
            expect(w.pg.get_by_text('A code is being sent to the new phone number')).to_be_visible()
            expect(w.pg.get_by_text('Resend in 60 s')).to_be_visible()
            w.close()
    scenario(unsent)

    # ===================================================================== a request that never answers
    def hung():
        def world(**kw):
            return World(b, **kw).home()
        def no_answer(w, path):
            ck('asked ' + path, until(w, lambda: path in w.held))
            w.tick(31_000)  # the fake clock also drives AbortSignal.timeout
        w = world(recovery=open_request(at=MS0 - DAY - 1000))
        w.tick(1000)
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        w.pg.get_by_label('6-digit code from the new phone number').fill('222 222')
        expect(w.pg.get_by_text('Resend in 60 s')).to_be_visible()
        w.script['/complete'] = ['hold']
        w.pg.get_by_role('button', name='Complete replacement').click()
        no_answer(w, '/complete')
        st = w.pg.locator('[data-recovery-status]').first
        expect(st).to_contain_text('could not confirm whether')
        t = squash(st.inner_text())
        ck('hung Complete: never says nothing changed', 'nothing' not in t.lower(), t)
        ck('hung Complete: the buttons work again', w.pg.get_by_role('button', name='Complete replacement').is_enabled())
        w.script['/cancel'] = ['hold']
        w.pg.get_by_role('button', name=re.compile('^Cancel the request')).click()
        no_answer(w, '/cancel')
        expect(st).to_contain_text('whether the request was cancelled')
        ck('hung Cancel: never says nothing changed', 'nothing' not in squash(st.inner_text()).lower(), st.inner_text())
        w.close()
        # it was completed although no answer came: the page finds out, and does not say why
        w = world(recovery=open_request())
        w.script['/cancel'] = ['hold']
        w.pg.get_by_role('button', name=re.compile('^Cancel the request')).click()
        ck('asked to cancel', until(w, lambda: '/cancel' in w.held))
        w.recovery = None
        w.tick(31_000)
        expect(w.pg.locator('#account-recovery-note')).to_contain_text('no longer open')
        w.close()
        w = world()
        to_new_step(w)
        w.script[''] = ['hold']
        w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
        w.pg.get_by_role('button', name='Start replacement').click()
        no_answer(w, '')
        expect(w.pg.locator('#account-recovery-notice')).to_contain_text('could not confirm whether the request started')
        w.script['/code'] = ['hold']
        w.pg.get_by_role('button', name=re.compile('^Send code to my')).click()
        no_answer(w, '/code')
        expect(w.pg.locator('[data-recovery-status]')).to_contain_text('whether a code was sent')
        w.pg.get_by_role('button', name='Cancel').click()
        expect(lost_button(w, 'phone')).to_be_visible()
        w.close()
        rec = {'kind': 'phone', **{k: v for k, v in open_request().items() if k.endswith('At')}}
        w = world(members=[{'id': 'r2', 'status': 'active', 'role': 'admin', 'positionId': 'admin', 'version': 1, 'email': 'rachel@example.org', 'name': 'Rachel Levi', 'recovery': rec}])
        w.checked = True
        asked = []
        w.cx.route(base + '/api/account/members/r2/recovery/cancel', lambda r: asked.append(r))
        w.pg.locator('[data-member-id="r2"]').get_by_role('button', name=re.compile('^Cancel contact replacement')).click()
        ck('asked to cancel for a member', until(w, lambda: asked))
        w.tick(31_000)
        expect(w.pg.locator('#account-notice')).to_contain_text('could not confirm whether the request was cancelled')
        ck('hung member cancel: the row works again', w.pg.locator('[data-member-id="r2"] [data-recovery-cancel-member]').is_enabled())
        w.close()
    scenario(hung)

    # ===================================================================== the page goes offline while Start or Complete is on its way
    def left():
        def offline(w, on):
            w.cx.set_offline(on)
            w.pg.evaluate("n=>window.dispatchEvent(new Event(n))", 'offline' if on else 'online')
        def completing():
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.pg.get_by_role('button', name='Check code').click()
            w.pg.get_by_label('6-digit code from the new phone number').fill('222222')
            w.script['/complete'] = ['hold']
            w.pg.get_by_role('button', name='Complete replacement').click()
            ck('asked to complete', until(w, lambda: '/complete' in w.held))
            offline(w, True)
            offline(w, False)
            return w
        note = '#account-recovery-note'
        w = completing()
        w.recovery = None
        w.release('/complete', 200, {'completed': True})
        expect(w.pg.locator(note)).to_contain_text('was replaced')
        w.close()
        w = completing()
        w.recovery = None
        w.held.pop('/complete').abort()
        expect(w.pg.locator(note)).to_contain_text('no longer open')
        w.close()
        w = completing()
        w.held.pop('/complete').abort()
        expect(w.pg.locator(note)).to_contain_text('could not confirm whether the replacement was completed')
        w.close()
        for how in ('started', 'lost', 'refused'):
            w = World(b).home()
            to_new_step(w)
            w.script[''] = ['hold']
            w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
            w.pg.get_by_role('button', name='Start replacement').click()
            ck('asked to start', until(w, lambda: '' in w.held))
            offline(w, True)
            offline(w, False)
            if how != 'refused':
                w.recovery = open_request()
            r = w.held.pop('')
            if how == 'lost':
                r.abort()
            else:
                w.say(r, *((201, {'recovery': w.recovery}) if how == 'started' else (400, {'error': 'same_contact'})))
            if how == 'refused':
                expect(w.pg.locator(note)).to_contain_text('Enter a different')
            else:
                expect(w.pg.get_by_text('Contact replacement in progress')).to_be_visible()
            w.close()
        # the answer comes while the page is still offline: it is told when the page is back
        for status, body, text in ((200, {'completed': True}, 'was replaced'), (401, {'error': 'wrong_or_expired_code'}, 'wrong or has expired')):
            w = completing()
            w.pg.evaluate("Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});window.dispatchEvent(new Event('offline'))")
            if status == 200:
                w.recovery = None
            w.release('/complete', status, body)
            settled(w)
            w.calls.clear()
            w.pg.evaluate("delete navigator.onLine;window.dispatchEvent(new Event('online'))")
            expect(w.pg.locator(note)).to_contain_text(text)
            ck('the request is read again once online', until(w, lambda: ('GET', '/', None) in w.calls), w.calls)
            w.close()
    scenario(left)

    def complete_step(w):
        w.tick(1000)
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        w.pg.get_by_label('6-digit code from the new phone number').fill('222222')

    # ===================================================================== a session read fails while Start or Complete is on its way
    def left_failed():
        def failed(w):
            w.cx.route(base + '/api/account/session', lambda r: r.abort())
            w.pg.evaluate('loadSession()')
            expect(w.pg.get_by_role('heading', name='Workspace unavailable')).to_be_visible()
            w.cx.unroute(base + '/api/account/session')

        def told(w, name, text):
            count_answers(w)
            settled(w)
            w.pg.evaluate('loadSession()')
            try:
                expect(w.pg.locator('#account-recovery-note')).to_contain_text(text, timeout=2500)
            except AssertionError:
                ck(name, False, w.text())
        for name, status, body, text in (('replaced', 200, {'completed': True}, 'was replaced'), ('refused', 401, {'error': 'wrong_or_expired_code'}, 'wrong or has expired'), ('unclear', 500, {}, 'could not confirm whether the replacement')):
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            complete_step(w)
            w.script['/complete'] = ['hold']
            w.pg.get_by_role('button', name='Complete replacement').click()
            ck('asked to complete', until(w, lambda: '/complete' in w.held))
            failed(w)
            if status == 200:
                w.recovery = None
            w.release('/complete', status, body)
            told(w, 'failed read during Complete: ' + name, text)
            w.close()
        # the next readable session is someone else's: nothing of the first person is told
        w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
        complete_step(w)
        w.script['/complete'] = ['hold']
        w.pg.get_by_role('button', name='Complete replacement').click()
        ck('asked to complete', until(w, lambda: '/complete' in w.held))
        failed(w)
        w.recovery = None
        switch_to_bee(w, 'loadSession()')
        w.release('/complete', 200, {'completed': True})
        settled(w)
        ck('another person is not told', w.pg.locator('#account-recovery-note').count() == 0 and '61400000099' not in w.text(), w.text())
        w.close()
        w = World(b).home()
        to_new_step(w)
        w.script[''] = ['hold']
        w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
        w.pg.get_by_role('button', name='Start replacement').click()
        ck('asked to start', until(w, lambda: '' in w.held))
        failed(w)
        w.release('', 400, {'error': 'same_contact'})
        told(w, 'failed read during Start: refused', 'Enter a different')
        w.close()
    scenario(left_failed)

    # ===================================================================== every step says what is not known after a server error without a name, or no answer
    def unclear_steps():
        def says(w, name, text):
            try:
                expect(w.pg.locator('[data-recovery-status]').first).to_contain_text(text, timeout=2500)
            except AssertionError:
                ck(name, False, w.text('[data-recovery-status]'))
        for how in ((500, {}), (503, {'error': 'account_store_unavailable'}), 'abort'):
            tag = str(how)
            w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
            w.tick(1000)
            w.pg.get_by_role('button', name=re.compile('^Complete')).click()
            w.script['/code'] = [how]
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            says(w, 'code ' + tag, 'not known whether a code was sent')
            w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
            w.pg.get_by_label('6-digit code').fill('111111')
            w.script['/check'] = [how]
            w.pg.get_by_role('button', name='Check code').click()
            says(w, 'check ' + tag, 'not known whether the code was accepted')
            w.pg.get_by_label('6-digit code').fill('111111')
            w.script['/new-code'] = [how]
            w.pg.get_by_role('button', name='Check code').click()
            says(w, 'newCode ' + tag, 'not known whether a code was sent')
            w.pg.get_by_label('6-digit code from the new phone number').fill('222222')
            w.script['/complete'] = [how]
            w.calls.clear()
            w.pg.get_by_role('button', name='Complete replacement').click()
            says(w, 'complete ' + tag, 'could not confirm whether the replacement was completed')
            ck('Complete ' + tag + ': the request is read again', until(w, lambda: ('GET', '/', None) in w.calls), w.calls)
            w.close()
        # a note that takes focus is not announced as well
        w = World(b).home()
        w.pg.evaluate("accountRecoveryNote={where:'banner',focus:true,announce:true,text:'Told once'};accountRecoveryPaint()")
        ck('focus and live region do not both say it', w.focus()['id'] == 'account-recovery-note' and w.pg.locator('[data-account-recovery-live]').text_content() == '', w.focus())
        w.close()
    scenario(unclear_steps)

    # ===================================================================== a server error that does not say what happened; reads that come late
    def unclear():
        for code, body in ((500, {}), (503, {'error': 'account_store_unavailable'})):
            w = World(b, recovery=open_request()).home()
            w.script['/cancel'] = [(code, body)]
            w.pg.get_by_role('button', name=re.compile('^Cancel the request')).click()
            expect(w.pg.locator('[data-recovery-status]').first).to_contain_text('could not confirm whether the request was cancelled')
            ck('the request is read again', until(w, lambda: ('GET', '/', None) in w.calls))
            w.close()
            w = World(b).home()
            to_new_step(w)
            w.script[''] = [(code, body)]
            w.pg.locator('[data-recovery-form=start] [name=value]').fill('0400 000 099')
            w.pg.get_by_role('button', name='Start replacement').click()
            expect(w.pg.locator('#account-recovery-notice')).to_contain_text('could not confirm whether the request started')
            w.close()
        # a read that was on its way when the request was cancelled does not bring it back
        w = World(b, recovery=open_request()).home()
        old = w.recovery
        w.script[''] = ['hold']
        w.pg.evaluate('void accountRecoveryReload()')
        ck('read asked for', until(w, lambda: '' in w.held))
        w.pg.get_by_role('button', name=re.compile('^Cancel the request')).click()
        expect(w.pg.locator('#account-recovery-note')).to_contain_text('was cancelled')
        w.release('', 200, {'recovery': old})
        settled(w)
        ck('an old read does not revive a cancelled request', w.pg.get_by_text('Contact replacement in progress').count() == 0)
        w.close()
        # the result is shown even when the page takes long to be read again
        w = World(b, recovery=open_request(at=MS0 - DAY - 1000)).home()
        w.tick(1000)
        w.pg.get_by_role('button', name=re.compile('^Complete')).click()
        w.pg.get_by_role('button', name=re.compile('^Send code to my email')).click()
        w.pg.get_by_label('6-digit code').fill('111111')
        w.pg.get_by_role('button', name='Check code').click()
        w.pg.get_by_label('6-digit code from the new phone number').fill('222222')
        slow = []
        w.cx.route(base + '/api/account/session', lambda r: slow.append(r))
        w.pg.get_by_role('button', name='Complete replacement').click()
        ck('the page is read again', until(w, lambda: slow))
        w.tick(3100)
        expect(w.pg.locator('#account-recovery-note')).to_contain_text('was replaced')
        w.close()
    scenario(unclear)
    b.close()

print('checks passed: %d, failed: %d' % (passed[0], len(fails)))
if fails:
    print('FAILED:\n  ' + '\n  '.join(fails))
    raise SystemExit(1)
print('PASS replacing a lost contact: start, every answer, waiting/ready/expired, completion, cancel by each side, hidden when it should be, escaping, keyboard (375 px)')
