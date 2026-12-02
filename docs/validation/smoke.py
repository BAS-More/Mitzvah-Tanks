"""Run normal account, invite, and guided-tour journeys against an isolated local preview."""
import argparse
import json
import re
import subprocess
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


@contextmanager
def preview(root):
    cmd = ["node", "scripts/preview.mjs", "--host", "127.0.0.1", "--port", "0", "--local-admin-fixture"]
    process = subprocess.Popen(cmd, cwd=root, stdout=subprocess.PIPE, text=True)
    try:
        startup = process.stdout.readline()
        match = re.search(r"127\.0\.0\.1:(\d+)", startup)
        if not match:
            raise RuntimeError(f"Preview failed to start: {startup!r}")
        yield f"http://127.0.0.1:{match[1]}"
    finally:
        process.terminate()
        process.wait(timeout=10)


def verify(origin, browser):
    errors = []

    def client(identity=None):
        headers = {"oai-authenticated-user-id": ""}
        if identity:
            subject = "local-preview-admin" if identity == "owner" else "test-" + identity
            headers = {
                "oai-authenticated-user-id": subject,
                "oai-authenticated-user-email": identity + "@example.invalid",
                "oai-authenticated-user-full-name": "Fixture " + identity,
            }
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
        member = client(role)
        member.get_by_role("button", name="Request access").click()
        expect(member.locator("h1")).to_have_text("Access request pending")
        owner.get_by_role("button", name="Refresh members").click()
        row = owner.locator("[data-member-id]").filter(has_text=f"{role}@example.invalid")
        row.locator("select").select_option(role)
        row.get_by_role("button", name="Approve access").click()
        expect(row).to_contain_text("Active")
        member.get_by_role("button", name="Check status").click()
        expect(member.locator("h1")).to_have_text(role.title() + " home")
        member.reload()
        expect(member.locator("h1")).to_have_text(role.title() + " home")
        assert urlparse(member.url).path == "/home/" + role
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
    new_member = client("new-member")
    new_member.goto(link)
    new_member.locator("#invite-redeem [name=name]").fill("Invited local driver")
    new_member.get_by_role("button", name="Finish setup").click()
    expect(new_member.locator("h1")).to_have_text("Driver home")
    print("PASS one local invitation accepted by its intended fixture account")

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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path, help="built Fieldbook checkout")
    parser.add_argument("--chromium", help="Chromium executable, if not installed through Playwright")
    args = parser.parse_args()
    with preview(args.repo.resolve()) as origin, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, executable_path=args.chromium, args=["--disable-dev-shm-usage"])
        try:
            verify(origin, browser)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
