"""Run normal account, invite, and guided-tour journeys against an isolated local preview."""
import argparse
import json
import re
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "qa-support"))
from session_fixture import fixture, member, members_env  # the one shared session fixture for Python harnesses


@contextmanager
def preview(root, members=()):
    """Local preview with the fixture flag; `members` are seeded as real members with real sessions.
    --real-sign-in: a browser sending no x-preview-member header is anonymous and signs in with a real emailed code."""
    cmd = ["node", "scripts/preview.mjs", "--host", "127.0.0.1", "--port", "0", "--local-admin-fixture", "--real-sign-in"]
    process = subprocess.Popen(cmd, cwd=root, stdout=subprocess.PIPE, text=True, env={**os.environ, **members_env(members)})
    try:
        startup = process.stdout.readline()
        match = re.search(r"127\.0\.0\.1:(\d+)", startup)
        if not match:
            raise RuntimeError(f"Preview failed to start: {startup!r}")
        yield f"http://127.0.0.1:{match[1]}"
    finally:
        process.terminate()
        process.wait(timeout=10)


def emailed_code(origin, address, deadline=15, poll_timeout=2):
    """The six-digit code the preview's captured email provider got for this address.
    Each poll is bounded by `poll_timeout` and the whole wait by `deadline` seconds, so a preview that accepts a connection
    and never answers fails the run instead of hanging it."""
    end = time.monotonic() + deadline
    silent = False
    while time.monotonic() < end:
        try:
            with urllib.request.urlopen(origin + "/__preview/mail?to=" + urllib.parse.quote(address), timeout=poll_timeout) as reply:
                return json.loads(reply.read())["code"]
        except urllib.error.HTTPError:
            silent = False  # answered: no mail yet
        except OSError:  # a timeout, a refused or reset connection
            silent = True
        time.sleep(0.1)
    if silent:
        raise AssertionError("the preview mail endpoint was unresponsive while waiting for a code for " + address)
    raise AssertionError("no code was emailed to " + address)


PENDING = [member(role, None, "pending") for role in ("organiser", "driver", "bochur")]


def verify(origin, browser):
    errors = []

    def client(identity=None):
        headers = fixture(identity)
        ctx = browser.new_context(extra_http_headers=headers, permissions=["clipboard-read", "clipboard-write"])
        ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort())
        page = ctx.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin)
        return page

    signed_out = client()
    expect(signed_out.get_by_role("heading", level=1)).to_have_text("Sign in to your workspace")
    owner = client("owner")
    expect(owner.get_by_role("heading", level=1)).to_have_text("Admin home")
    for role in ["organiser", "driver", "bochur"]:
        person = client(role)
        expect(person.get_by_role("heading", level=1)).to_have_text("Sign in to your workspace")  # pending: no access yet
        owner.get_by_role("button", name="Refresh members").click()
        row = owner.locator("[data-member-id]").filter(has_text=f"{role}@example.invalid")
        row.locator("select").select_option(role)
        row.get_by_role("button", name="Approve access").click()
        expect(row).to_contain_text("Active")
        person.reload()
        expect(person.locator("h1")).to_have_text(role.title() + " home")
        assert urlparse(person.url).path == "/home/" + role
    print("PASS signed-out landing, Admin home and approval/reload for three crew roles")

    owner.goto(origin + "/home/admin#invite-people")
    row = owner.locator("[data-invite-row]").first
    row.locator("[name=email]").fill("new-member@example.invalid")
    row.locator("[name=positionId]").select_option("driver")
    owner.get_by_role("button", name="Create invitation links").click()
    invitation = owner.locator("#invite-history [data-invite-id]").filter(has_text="new-member@example.invalid")
    invitation.get_by_role("button", name="Copy link").click()
    fallback = invitation.locator("[data-invite-link] input")
    link = fallback.input_value() if fallback.is_visible() else owner.evaluate("navigator.clipboard.readText()")
    assert link.startswith(origin + "/join#invite=")
    print("PASS one local invitation link created for its intended recipient")

    # The invited person has no ChatGPT and no header: they sign in with the emailed code and finish setup.
    newcomer_context = browser.new_context()
    newcomer_context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort())
    newcomer = newcomer_context.new_page()
    newcomer.on("pageerror", lambda error: errors.append(str(error)))
    newcomer.goto(link)
    newcomer.get_by_label("Phone number or email").fill("new-member@example.invalid")
    newcomer.get_by_role("button", name="Send code").click()
    newcomer.get_by_label("6-digit code").fill(emailed_code(origin, "new-member@example.invalid"))
    newcomer.get_by_role("button", name="Sign in", exact=True).click()
    newcomer.get_by_label("Your display name").fill("New Member")
    newcomer.get_by_role("button", name="Finish setup").click()
    expect(newcomer.locator("h1")).to_have_text("Driver home")
    owner.reload()
    expect(owner.locator("#invite-history [data-invite-id]").filter(has_text="new-member@example.invalid")).to_contain_text("Accepted")
    print("PASS the invitation was accepted through the real sign-in: emailed code, Finish setup, driver home, Admin history shows Accepted")

    owner.goto(origin + "/practice")
    expect(owner.locator("#persona")).to_be_visible()
    owner.goto(origin + "/phones")
    expect(owner.locator("h1")).to_have_text("Phone preview")
    assert owner.locator("iframe").count() >= 1
    owner.goto(origin + "/tour")
    owner.wait_for_function("typeof ready !== 'undefined' && ready")
    lessons = json.loads(owner.locator("#lessons").text_content())
    assert len(lessons) == 19
    for index, lesson in enumerate(lessons):
        owner.locator("#pick").select_option(str(index))
        owner.frames[-1].wait_for_function("([person, tabId]) => personId === person && tab === tabId", arg=[lesson["role"], lesson["page"]])
        expect(owner.locator("#error")).to_be_hidden()
    print(f"PASS practice, phone preview and {len(lessons)} tour destinations")

    for route in ["/checklist", "/fieldbook.html", "/manifest.json", "/sw.js", "/icon-192.png", "/icon-512.png"]:
        response = owner.request.get(origin + route)
        assert response.ok and len(response.body()) > 0, (route, response.status)
    assert not errors, errors
    print("PASS six review and install assets; zero uncaught page errors")


def selfcheck_mail():
    """No browser: emailed_code returns a code, and fails fast (not hangs) on a preview that accepts a connection and never answers."""
    import http.server
    import socket
    import threading

    class Preview(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = json.dumps({"code": "123456", "count": 1}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    good = http.server.HTTPServer(("127.0.0.1", 0), Preview)
    threading.Thread(target=good.serve_forever, daemon=True).start()
    assert emailed_code(f"http://127.0.0.1:{good.server_port}", "a@example.com") == "123456"
    good.shutdown()
    silent = socket.socket()
    silent.bind(("127.0.0.1", 0))
    silent.listen(5)
    held = []
    def accept():
        try:
            while True:
                held.append(silent.accept()[0])
        except OSError:
            pass

    threading.Thread(target=accept, daemon=True).start()
    started = time.monotonic()
    try:
        emailed_code(f"http://127.0.0.1:{silent.getsockname()[1]}", "a@example.com", deadline=3, poll_timeout=1)
    except AssertionError as error:
        assert "unresponsive" in str(error), error
    else:
        raise AssertionError("a silent preview did not fail")
    assert time.monotonic() - started < 8, "the wait was not bounded"
    silent.close()
    print("PASS emailed_code is bounded per request and overall")


def main():
    if "--selfcheck-mail" in sys.argv:
        return selfcheck_mail()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path, help="built Fieldbook checkout")
    parser.add_argument("--chromium", help="Chromium executable, if not installed through Playwright")
    args = parser.parse_args()
    with preview(args.repo.resolve(), PENDING) as origin, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, executable_path=args.chromium, args=["--disable-dev-shm-usage"])
        try:
            verify(origin, browser)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
