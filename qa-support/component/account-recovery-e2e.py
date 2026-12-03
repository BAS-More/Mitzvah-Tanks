"""Replacing a lost Admin contact, end to end: the real screens against the built Worker (dist/server/index.js) in a test host.

account-recovery-host.mjs runs the Worker with an in-memory database, invented Admins, a captured email provider and a clock
that this test moves (the way the Node suites move Date.now()), so "24 hours later" takes no waiting. The page clock moves with it.
Covered: sign in by email code; start a request (code on the remaining email, new phone); the notices; the open request after a reload;
the wait; complete (code on the email, code on the new phone taken from the queue by the claim helper, not by the relay's HTTP route); the replaced contact; another device
signed out; a second request cancelled by another Admin with the extra check; and the member's own page learning of it.
Set MT_SHOTS to write 375 px screenshots (recovery-e2e-*.png, invented data only)."""
import json, os, re, subprocess, sys, time, urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

app = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
shots = os.environ.get('MT_SHOTS')
DAY = 86400_000
host = subprocess.Popen(['node', str(Path(__file__).with_name('account-recovery-host.mjs'))], cwd=app, stdout=subprocess.PIPE, text=True)


def mel(ms):
    # Melbourne is UTC+11 from the first Sunday of October to the first Sunday of April (both changes at 16:00 UTC the day before), else UTC+10.
    # Written out because Windows Python has no time zone data of its own.
    at = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)

    def change(month):
        first = datetime(at.year, month, 1, tzinfo=timezone.utc)
        return first + timedelta(days=(6 - first.weekday()) % 7, hours=-8)
    d = at.astimezone(timezone(timedelta(hours=10 if change(4) <= at < change(10) else 11)))
    return '%d %s %d, %d:%s %s' % (d.day, d.strftime('%b'), d.year, d.hour % 12 or 12, d.strftime('%M'), 'am' if d.hour < 12 else 'pm')


try:
    hello = json.loads(host.stdout.readline())
    origin, T0 = hello['origin'], hello['now']
    assert origin.startswith('http://127.0.0.1:')

    def get(path, method='GET'):
        try:
            with urllib.request.urlopen(urllib.request.Request(origin + path, method=method)) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as err:
            return {'status': err.code}

    def mail_count(to):
        return get('/__test/mail?to=' + to).get('count', 0)

    def mail_code(to, after):
        for _ in range(80):
            got = get('/__test/mail?to=' + to)
            if got.get('count', 0) > after:
                return got['code']
            time.sleep(0.1)
        raise AssertionError('no email code for ' + to)

    def claimed_code(phone):
        for _ in range(80):
            got = get('/__test/claim-code')
            if got.get('phone') == phone:
                return got['code']
            time.sleep(0.1)
        raise AssertionError('the relay was given no code for ' + phone)

    def move_clock(ms):
        return get('/__test/clock?add=%d' % ms, 'POST')['now']

    def utc(*when):
        return int(datetime(*when, tzinfo=timezone.utc).timestamp() * 1000)
    for at, want in [((2026, 7, 2, 2), '2 Jul 2026, 12:00 pm'), ((2026, 12, 3, 2), '3 Dec 2026, 1:00 pm'), ((2026, 4, 4, 15, 59), '5 Apr 2026, 2:59 am'), ((2026, 4, 4, 16), '5 Apr 2026, 2:00 am'),
                     ((2026, 10, 3, 15, 59), '4 Oct 2026, 1:59 am'), ((2026, 10, 3, 16), '4 Oct 2026, 3:00 am')]:
        assert mel(utc(*at)) == want, (at, mel(utc(*at)))

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'), headless=True, args=['--no-sandbox', '--disable-gpu'])
        errors, pages = [], []

        def person(width=375):
            cx = browser.new_context(viewport={'width': width, 'height': 740}, service_workers='block')
            cx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
            page = cx.new_page()
            page.set_default_timeout(8000)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('dialog', lambda d: d.accept())
            page.clock.install(time=datetime.fromtimestamp(T0 / 1000, tz=timezone.utc))
            pages.append(cx)
            return page

        def sign_in(page, email):
            before = mail_count(email)
            page.goto(origin + '/')
            page.get_by_label('Phone number or email').fill(email)
            page.get_by_role('button', name='Send code').click()
            page.get_by_label('6-digit code').fill(mail_code(email, before))
            page.get_by_role('button', name='Sign in', exact=True).click()
            expect(page.get_by_role('heading', name='Admin home')).to_be_visible()

        def shot(page, name):
            if shots:
                page.screenshot(path=os.path.join(shots, 'recovery-e2e-' + name + '.png'))

        def no_overflow(page, tag):
            assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth'), 'horizontal scroll: ' + tag

        # ---- Ava signs in on two devices, then starts a replacement of her lost phone ----
        ava, ava_other = person(), person()
        sign_in(ava, 'ava@example.com')
        move_clock(120_000)  # one code a minute to a contact
        sign_in(ava_other, 'ava@example.com')
        move_clock(120_000)
        ava.get_by_text('My account').click()
        expect(ava.locator('[data-account-contacts]')).to_contain_text('+61400000001')
        ava.get_by_role('button', name=re.compile('^I have lost this contact: phone')).click()
        before = mail_count('ava@example.com')
        ava.get_by_role('button', name=re.compile('^Send code to my email')).click()
        ava.get_by_label('6-digit code').fill(mail_code('ava@example.com', before))
        ava.get_by_role('button', name='Check code').click()
        ava.get_by_label('New phone number').fill('0400 000 099')
        shot(ava, '1-new-contact')
        started = get('/__test/clock?add=0', 'POST')['now']
        ava.get_by_role('button', name='Start replacement').click()
        expect(ava.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
        banner = ava.locator('[data-account-recovery-banner]')
        text = re.sub(r'\s+', ' ', banner.inner_text().replace(' ', ' '))
        assert '+61400000099' in text, text
        assert mel(started + DAY) in text and 'Australia/Melbourne' in text, (mel(started + DAY), text)
        assert mel(started + 8 * DAY) in text, text
        assert 'Complete replacement' not in text, 'not ready yet'
        no_overflow(ava, 'open request')
        shot(ava, '2-waiting')
        notices = get('/__test/notices')
        assert sorted(sum([n['to'] for n in notices], [])) == ['ava@example.com', 'ben@example.com', 'cid@example.com'], notices
        assert not any(re.search(r'\d{6}', n['text']) or '61400000099' in n['text'] for n in notices), 'a notice carries no code and no new contact'

        # ---- a reload, still waiting; completing too early is not offered ----
        ava.reload()
        expect(ava.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()
        assert ava.get_by_role('button', name=re.compile('^Complete')).count() == 0

        # ---- the wait ends ----
        move_clock(DAY + 600_000)
        ava.clock.fast_forward(DAY + 600_000)
        expect(ava.get_by_role('button', name=re.compile('^Complete'))).to_be_visible()
        assert 'You can complete it now' in ava.locator('[data-account-recovery-banner]').inner_text()
        shot(ava, '3-ready')
        ava.get_by_role('button', name=re.compile('^Complete')).click()
        before = mail_count('ava@example.com')
        ava.get_by_role('button', name=re.compile('^Send code to my email')).click()
        ava.get_by_label('6-digit code').fill(mail_code('ava@example.com', before))
        ava.get_by_role('button', name='Check code').click()
        expect(ava.get_by_label('6-digit code from the new phone number')).to_be_visible()
        ava.get_by_label('6-digit code from the new phone number').fill(claimed_code('61400000099'))
        shot(ava, '4-new-code')
        no_overflow(ava, 'complete step')
        ava.get_by_role('button', name='Complete replacement').click()
        done = ava.locator('#account-recovery-note')
        expect(done).to_be_visible()
        assert 'phone number was replaced with +61400000099' in re.sub(r'\s+', ' ', done.inner_text()), done.inner_text()
        ava.get_by_text('My account').click()
        expect(ava.locator('[data-account-contacts]')).to_contain_text('+61400000099')
        shot(ava, '5-done')
        # every other device was signed out; this one stayed
        ava_other.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(ava_other.get_by_role('heading', name='Sign in to your workspace')).to_be_visible()
        notices = get('/__test/notices')
        assert len(notices) == 6 and all('replaced' in n['text'] for n in notices[3:]), notices

        # ---- a second request, cancelled by another Admin with the extra check ----
        ava.reload()
        expect(ava.get_by_role('heading', name='Admin home')).to_be_visible()
        ava.get_by_text('My account').click()
        ava.get_by_role('button', name=re.compile('^I have lost this contact: phone')).click()
        move_clock(120_000)
        before = mail_count('ava@example.com')
        ava.get_by_role('button', name=re.compile('^Send code to my email')).click()
        ava.get_by_label('6-digit code').fill(mail_code('ava@example.com', before))
        ava.get_by_role('button', name='Check code').click()
        ava.get_by_label('New phone number').fill('0400 000 098')
        ava.get_by_role('button', name='Start replacement').click()
        expect(ava.get_by_role('heading', name='Contact replacement in progress')).to_be_visible()

        ben = person()
        sign_in(ben, 'ben@example.com')
        row = ben.locator('[data-member-id]').filter(has_text='Ava Cohen')
        expect(row).to_contain_text('Contact replacement open (lost phone)')
        assert '+614' not in row.inner_text(), 'the list shows no contact value'
        no_overflow(ben, 'member list')
        shot(ben, '6-member-list')
        before = mail_count('ben@example.com')
        row.get_by_role('button', name='Cancel contact replacement for Ava Cohen').click()
        dialog = ben.locator('#check-dialog')
        expect(dialog).to_be_visible()
        got = None
        for _ in range(80):
            if mail_count('ben@example.com') > before:
                got = mail_code('ben@example.com', before)
                break
            claim = get('/__test/claim-code')
            if claim.get('phone') == '61400000002':
                got = claim['code']
                break
            time.sleep(0.1)
        assert got, 'no code for the extra check'
        dialog.get_by_label('6-digit code').fill(got)
        dialog.get_by_role('button', name='Confirm').click()
        expect(ben.locator('#account-notice')).to_contain_text('was cancelled')
        expect(ben.locator('[data-member-id]').filter(has_text='Ava Cohen')).not_to_contain_text('Contact replacement open')
        # Ava learns of it on her next read of the session; nothing takes focus from where she is
        ava.locator('#member-search').focus()
        ava.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(ava.locator('#account-recovery-note')).to_contain_text('no longer open')
        assert ava.evaluate('document.activeElement.id') == 'member-search'
        shot(ava, '7-cancelled-elsewhere')
        assert not errors, errors
        for cx in pages:
            cx.close()
        browser.close()
    print('PASS replacing a lost contact end to end: sign in, start, notices, wait 24 hours, complete with a code on each contact, other device signed out, cancel by another Admin with the extra check')
finally:
    if host.poll() is None:
        host.terminate()
        try:
            host.wait(5)
        except subprocess.TimeoutExpired:
            host.kill()
