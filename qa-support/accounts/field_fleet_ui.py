"""Walk one signed-in Melbourne shift through organiser, mobile Driver and Bochur, without entering practice."""
import os
from playwright.sync_api import expect, sync_playwright
from field_fleet import setup_members
from harness import server, fixture, roster


UI_ROLES={'ari':'organiser','daniel':'driver','eli':'driver','mendel':'bochur'}


def walk(origin, req):
    members=setup_members(req,UI_ROLES)
    errors=[]
    with sync_playwright() as api:
        browser=api.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),headless=True,
                                    args=['--disable-dev-shm-usage','--disable-gpu'])
        def open_home(user,width):
            ctx=browser.new_context(extra_http_headers=fixture(user),viewport={'width':width,'height':800})
            ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
            page=ctx.new_page()
            page.set_default_timeout(6000)
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.goto(origin)
            return page
        org=open_home('ari',1150)
        def summary(page,label):page.get_by_text(label,exact=True).filter(visible=True).first.click()
        def form(page,action):return page.locator('form[data-field-action="'+action+'"]')
        def submit(f):f.get_by_role('button').click()
        def open_shift(page):
            page.get_by_role('link',name='View shift',exact=True).click()
            expect(page.get_by_role('heading',name='Tank 01 · Caulfield · Shift details')).to_be_visible()
        def stock(panel):
            summary(panel,'Stock, partners and driver cover')
            summary(panel,'Tank stock')
        expect(org.get_by_role('heading',name='Fleet')).to_be_visible()
        summary(org,'Add tank')
        f=form(org,'createTank')
        f.get_by_label('Tank name').fill('Tank 01 · Caulfield')
        f.get_by_label('Seats including driver').fill('4')
        f.get_by_label('Bochur limit').fill('6')
        submit(f)
        expect(org.get_by_role('heading',name='Tank 01 · Caulfield',exact=True)).to_be_visible()
        summary(org,'Schedule shift')
        f=form(org,'createShift')
        for key,val in [('date','2026-12-03'),('start','09:00'),('end','14:00'),('pickup','Caulfield Park'),
                        ('destination','Carnegie'),('returnTo','Caulfield Park')]: f.locator('[name="'+key+'"]').fill(val)
        f.locator('select[name=driverId]').select_option(members['daniel'])
        submit(f)
        expect(org.get_by_role('heading',name='Tank 01 · Caulfield · Shift details')).to_be_visible()
        summary(org,'Assign a bochur');f=form(org,'assignCrew')
        f.locator('select[name=memberId]').select_option(members['mendel'])
        f.get_by_label('Travel').select_option('ride');submit(f)
        expect(org.get_by_text('Example mendel · riding · assigned')).to_be_visible()
        org.get_by_role('link',name='Back to tank').click()
        org.get_by_role('link',name='Fleet',exact=True).click()
        org.get_by_role('link',name='View tank').click()
        open_shift(org)
        driver=open_home('daniel',390);open_shift(driver)
        driver.get_by_role('button',name='Accept driving shift').click()
        expect(driver.locator('.account-data').get_by_text('accepted',exact=True)).to_be_visible()
        bochur=open_home('mendel',390);open_shift(bochur)
        summary(bochur,'Accept crew assignment')
        submit(form(bochur,'acceptCrew'))
        expect(bochur.get_by_text('Example mendel · riding · accepted')).to_be_visible()
        org.reload()
        summary(org,'Edit shift');edit=form(org,'editShift')
        expect(edit.get_by_label('Pickup location')).to_have_value('Caulfield Park')
        edit.get_by_label('Pickup time').fill('09:30');edit.get_by_label('Destination').fill('Elsternwick');submit(edit)
        expect(org.get_by_text('Example mendel · riding · assigned')).to_be_visible()
        expect(org.locator('.account-data').get_by_text('assigned',exact=True)).to_be_visible()
        assert driver.locator('form[data-field-action="editShift"]').count()==0
        driver.reload();expect(driver.get_by_text('2026-12-03 · 09:30–14:00')).to_be_visible()
        driver.get_by_role('button',name='Accept driving shift').click()
        expect(driver.locator('.account-data').get_by_text('accepted',exact=True)).to_be_visible()
        bochur.reload();summary(bochur,'Accept crew assignment');submit(form(bochur,'acceptCrew'))
        expect(bochur.get_by_text('Example mendel · riding · accepted')).to_be_visible()
        org.reload()
        summary(org,'Stock, partners and driver cover')
        summary(org,'Driver cover')
        offer=org.locator('[data-fleet-action="addDriverOffer"]')
        offer.get_by_label('Replacement driver').select_option(members['eli']);submit(offer)
        expect(org.locator('[data-fleet-note]')).to_have_text('Saved.')
        summary(org,'Tank stock')
        summary(org,'Add stock item');item=org.locator('[data-fleet-action="item"]')
        item.get_by_label('Item name').fill('Kits');item.get_by_label('Unit',exact=True).fill('kits');item.get_by_label('Opening count').fill('10');submit(item)
        expect(org.locator('[data-fleet-body]')).to_contain_text('Kits · 10 kits')
        driver.reload();stock(driver);summary(driver,'Kits · 10 kits')
        count=driver.locator('[data-fleet-action="count"]')
        count.get_by_label('Counted quantity').fill('8');count.get_by_label('Count note').fill('Two distributed.')
        submit(count);expect(driver.locator('[data-fleet-body]')).to_contain_text('Kits · 8 kits')
        driver.reload();driver.get_by_role('button',name='Release driving assignment').click()
        expect(driver.get_by_text('This record is unavailable to your account.')).to_be_visible()
        replacement=open_home('eli',390)
        summary(replacement,'Replacement driving offers')
        expect(replacement.get_by_role('button',name='Accept replacement shift')).to_be_visible()
        replacement.get_by_role('button',name='Accept replacement shift').click()
        expect(replacement.get_by_role('heading',name='Tank 01 · Caulfield · Shift details')).to_be_visible()
        expect(replacement.locator('.account-data').get_by_text('accepted',exact=True)).to_be_visible()
        org.reload()
        expect(org.locator('.account-data').get_by_text('Example eli',exact=True)).to_be_visible()
        assert not errors,errors
        browser.close()
    print('PASS browser: Fleet → tank → shift; signed-in driver/bochur acceptance, shift edit and re-acceptance, field stock count, standby replacement inbox and accepted reassignment; zero uncaught page errors')


if __name__=='__main__':
    with server(True, members=roster(UI_ROLES)) as (origin,req):walk(origin,req)
