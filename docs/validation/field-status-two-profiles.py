"""Isolated organiser and Bochur browser sessions for a shared field shift. No real handset or external delivery."""
import os
import sys
from pathlib import Path
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "qa-support" / "accounts"))
from field_fleet import setup_members
from harness import server, fixture, roster


PEOPLE = {"ari": "organiser", "mendel": "bochur"}


def exercise(origin, request):
    people = setup_members(request, PEOPLE)

    def change(action, **values):
        code, data = request("ari", "/api/v1/field/roster", "POST",
                             {"requestId": str(uuid4()), "action": action, **values})
        assert code in (200, 201), data
        return data

    tank = change("createTank", name="Caulfield", seats=4, capacity=6)["id"]
    shift = change("createShift", tankId=tank, date="2026-12-03", start="09:00", end="14:00",
                   pickup="Caulfield Park", destination="Carnegie", returnTo="Caulfield Park")["id"]
    change("assignCrew", shiftId=shift, version=1, memberId=people["mendel"], travel="meet")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE"),
                                     args=["--disable-dev-shm-usage"])
        errors = []
        def member(user):
            ctx=browser.new_context(extra_http_headers=fixture(user), viewport={"width":390,"height":844})
            ctx.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
            page=ctx.new_page()
            page.clock.install()
            page.on("pageerror",lambda error: errors.append(str(error)))
            page.goto(origin)
            return page
        org=member("ari")
        expect(org.get_by_role("heading",name="In-app reminders")).to_be_visible()
        expect(org.locator("[data-wa-operation]")).to_have_count(0)
        admin=member("owner")
        setup=admin.locator("[data-wa-operation]")
        setup.locator("summary").click()
        relay=setup.locator("[data-wa-relay]")
        expect(relay).to_have_text("No relay check-in received")
        # Exercise a missed refresh in the open browser while the real settings and role gates are in use.
        _,settings=request("owner","/api/field/whatsapp")
        settings["operation"]["relay"]={"state":"paired","engine":"GOWS","lastSeen":1796191200,"online":True,"freshForSeconds":60}
        admin.route("**/api/field/whatsapp",lambda r:r.fulfill(json=settings))
        admin.clock.fast_forward(31000)
        expect(relay).to_have_text("Relay online · Dedicated phone paired and verified")
        expect(setup.locator("[data-wa-seen]")).to_contain_text("Australia/Melbourne")
        admin.unroute("**/api/field/whatsapp")
        admin.route("**/api/field/whatsapp",lambda r:r.fulfill(status=503,json={"error":"fixture_unavailable"}))
        admin.clock.fast_forward(61000)
        expect(relay).to_have_text("Relay offline · current phone status unknown")
        admin.close()
        crew=member("mendel")
        crew.get_by_role("link",name="View shift",exact=True).click()
        panel=crew.locator("#field-status")
        plan=panel.locator("[data-field-travel]")
        plan.get_by_label("Estimated drive (minutes)").fill("20")
        plan.get_by_label("Remind me before I need to leave (minutes)").fill("10")
        plan.get_by_role("button",name="Save reminder time").click()
        expect(panel).to_contain_text("8:40")
        expect(panel).to_contain_text("8:30")
        panel.get_by_label("Meeting point (optional)").fill("West gate")
        panel.get_by_role("button",name="Need help",exact=True).click()
        expect(panel).to_contain_text("Awaiting organiser acknowledgement")
        org.clock.fast_forward(61000)
        alert=org.get_by_role("listitem").filter(has_text="Crew needs help")
        expect(alert).to_contain_text("Example mendel")
        expect(alert).to_contain_text("West gate")
        alert.get_by_role("button",name="Acknowledge").click()
        expect(alert).to_contain_text("Acknowledged")
        crew.clock.fast_forward(61000)
        expect(panel).to_contain_text("Organiser acknowledged")
        crew.reload()
        expect(panel).to_contain_text("Organiser acknowledged")
        expect(panel).to_contain_text("8:40")
        assert not errors, errors
        browser.close()

if __name__=="__main__":
    with server(True, members=roster(PEOPLE)) as (origin,request):
        exercise(origin,request)
    print("PASS separate Admin, organiser and Bochur mobile sessions. Admin relay status expires in an open tab after a missed check-in. Travel timing, help alerts, acknowledgement and reload persistence passed. External sends: 0.")
