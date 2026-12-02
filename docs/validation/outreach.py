"""Exercise the public visitor and private staff boundaries through the built Worker."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

sys.dont_write_bytecode = True
from smoke import preview


def check(origin):
    def request(path, actor='', body=None, method=None, form=False, expected=200):
        headers={'oai-authenticated-user-id':actor,'oai-authenticated-user-full-name':actor,'oai-authenticated-user-email':actor+'@example.invalid'}
        data=None
        if body is not None:
            headers.update({'Origin':origin,'Content-Type':'application/x-www-form-urlencoded' if form else 'application/json'})
            data=(urlencode(body) if form else json.dumps(body)).encode()
        try: result=urlopen(Request(origin+path,headers=headers,data=data,method=method),timeout=8)
        except HTTPError as err: result=err
        with result:
            content=result.read().decode()
            assert result.status==expected,(path.split('?')[0],result.status,expected,content[:240])
            return json.loads(content) if 'application/json' in result.headers.get('content-type','') else content
    admin='local-preview-admin'; request('/api/account/session',admin)
    for name in ['mendel','dovi','outsider']:
        m=request('/api/account/request',name,{})['account']
        request('/api/account/members',admin,{'id':m['id'],'version':m['version'],'status':'active','positionId':'bochur'},'PATCH')
    def roster(action,**values):
        return request('/api/v1/field/roster',admin,{'requestId':str(uuid4()),'action':action,**values},expected=201 if action.startswith('create') else 200)
    tank=roster('createTank',name='Caulfield',seats=4,capacity=5)['id']
    shift=roster('createShift',tankId=tank,date='2026-12-03',start='09:00',end='14:00',pickup='Caulfield Park',destination='Caulfield Park',returnTo='Caulfield Park')['id']
    mid=request('/api/account/session','mendel')['account']['id']; did=request('/api/account/session','dovi')['account']['id']
    roster('assignCrew',shiftId=shift,version=1,memberId=mid,travel='ride');roster('assignCrew',shiftId=shift,version=2,memberId=did,travel='meet')
    url='/api/v1/field/outreach'; path=url+'?shiftId='+shift
    def write(actor,body,status=200):return request(url,actor,{'shiftId':shift,**body},expected=status)
    assert request('/api/v1/health')['status']=='ready';assert request('/api/v1/community')['timeZone']=='Australia/Melbourne'
    request(path,'outsider',expected=403);request(path,expected=401)
    activity={'action':'activity','id':str(uuid4()),'kind':'Tefillin','quantity':3,'firstTime':2,'stop':'Caulfield Park','note':''}
    write('mendel',activity);write('mendel',activity);write('mendel',{**activity,'firstTime':1},409)
    summary=request(url+'/summary?'+urlencode({'shiftId':shift,'from':'2026-12-01','to':'2026-12-31'}),'mendel');assert summary['totals']=={'Tefillin':3} and summary['firstTime']==2
    assert request(path,'dovi')['activities']==[]
    invite={'action':'invite','stop':'Caulfield Park','meeting':'Conversation','id':str(uuid4()),'token':uuid4().hex+uuid4().hex}
    token=write('mendel',invite,201);assert write('mendel',invite,201)['id']==token['id']
    form=request(token['path']);assert 'Caulfield Park' in form and 'example.invalid' not in form
    data={'name':'Sample visitor','channel':'Email','contact':'visitor@example.invalid','note':'Private sample note','request':'Follow up'}
    request(token['path'],body=data,form=True,expected=400)
    data['consent']='yes'
    def submit():
        req=Request(origin+token['path'],data=urlencode(data).encode(),headers={'Content-Type':'application/x-www-form-urlencoded','Origin':origin,'oai-authenticated-user-id':''})
        try:
            with urlopen(req) as result:return result.status
        except HTTPError as error:return error.code
    with ThreadPoolExecutor(max_workers=2) as exe: assert sorted(exe.map(lambda _:submit(),range(2)))==[200,410]
    assert 'Private sample note' not in request(token['path'],expected=410)
    row=request(path,'mendel')['contacts'][0];assert row['contact']=='visitor@example.invalid' and row['note']=='Private sample note'
    assert request(path,'dovi')['contacts']==[]
    write('dovi',{'action':'followup','id':row['id'],'version':row['version'],'status':'Closed'},409)
    delegate='delegated-organiser'
    position=request('/api/account/positions',admin,{
        'name':'Caulfield follow-up organiser','baseRole':'organiser','tank':tank,
        'grants':{'roster':'read:assigned','followup':'write:assigned','reassignFollowup':'write:assigned'},
    },expected=201)['position']
    member=request('/api/account/request',delegate,{})['account']
    request('/api/account/members',admin,{'id':member['id'],'version':member['version'],'status':'active','positionId':position['id']},'PATCH')
    delegated=request(path,delegate)
    assert delegated['rights']['reassign'] and delegated['contacts'][0]['id']==row['id']
    write(delegate,{'action':'followup','id':row['id'],'version':row['version'],'status':'In progress','ownerId':did})
    current=request(path,'dovi')['contacts'][0]
    assert current['status']=='In progress' and not request(path,'mendel')['contacts']
    other_tank=roster('createTank',name='Second tank',seats=2,capacity=2)['id']
    other_shift=roster('createShift',tankId=other_tank,date='2026-12-03',start='09:00',end='14:00',pickup='A',destination='B',returnTo='A')['id']
    assert request(url+'?shiftId='+other_shift,delegate,expected=403)=={'error':'forbidden'}
    roster('removeCrew',shiftId=shift,version=3,memberId=did)
    assert request(path,'dovi',expected=403)=={'error':'forbidden'}
    assert write('dovi',{'action':'followup','id':row['id'],'version':current['version'],'status':'Closed'},403)=={'error':'forbidden'}
    remaining=request(path,delegate)
    assert remaining['contacts'][0]==current and did not in {owner['id'] for owner in remaining['owners']}
    other=write('mendel',{'action':'invite','stop':'Another stop','meeting':'Other'},201)
    write('mendel',{'action':'revoke','id':other['id']});request(other['path'],expected=410)
    print('PASS public visitor form, one-use parallel submission, QR replay and revoke, consent, role-isolated follow-up reassignment and period totals')
    print('PASS tank-delegated organiser can reassign a private follow-up, another tank is denied, and a removed owner cannot read or change the retained record')
    return shift

def check_ui(origin,shift,chromium):
    from playwright.sync_api import expect, sync_playwright
    with sync_playwright() as pw:
        browser=pw.chromium.launch(**({'executable_path':chromium} if chromium else {}))
        member=browser.new_context(viewport={'width':390,'height':844},extra_http_headers={'oai-authenticated-user-id':'mendel','oai-authenticated-user-full-name':'Mendel','oai-authenticated-user-email':'mendel@example.invalid'})
        guest=browser.new_context(viewport={'width':390,'height':844},extra_http_headers={'oai-authenticated-user-id':''})
        for ctx in [member,guest]:ctx.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
        page=member.new_page();visitor=guest.new_page();errors=[]
        for tab in [page,visitor]:tab.on('pageerror',lambda err:errors.append(str(err)))
        page.goto(origin+'/home/bochur');page.get_by_role('link',name='View shift').click()
        panel=page.locator('[data-field-outreach]');panel.get_by_text('Outreach and visitor follow-ups',exact=True).click()
        panel.get_by_text('Create a visitor QR code',exact=True).click();panel.get_by_role('button',name='Create one-use QR code').click()
        expect(panel.get_by_role('img',name='QR code for this link')).to_be_visible()
        href=panel.get_by_role('link',name='Open visitor form').get_attribute('href');assert href.startswith(origin+'/visit/')
        visitor.goto(href);expect(visitor.get_by_role('heading',name='Let’s connect')).to_be_visible()
        visitor.get_by_label('Your name').fill('Browser guest');visitor.get_by_label('How should we contact you?').select_option('Email')
        visitor.get_by_label('Phone number or email address').fill('browser@example.invalid');visitor.get_by_role('checkbox').check()
        visitor.get_by_role('button',name='Send follow-up request').click();expect(visitor.get_by_role('heading',name='Thank you')).to_be_visible()
        page.reload();panel.get_by_text('Outreach and visitor follow-ups',exact=True).click();panel.get_by_text('Visitor follow-ups',exact=True).click();panel.get_by_text('Browser guest',exact=True).click()
        expect(panel.get_by_text('Email · browser@example.invalid')).to_be_visible();assert not errors,errors
        browser.close()
    print('PASS two independent mobile browser contexts: QR rendered, anonymous visitor submitted, signed-in owner read the follow-up')

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('repo',nargs='?',default='.',type=Path);parser.add_argument('--browser',action='store_true');parser.add_argument('--chromium');args=parser.parse_args()
    with preview(args.repo.resolve()) as origin:
        shift=check(origin)
        if args.browser or args.chromium:check_ui(origin,shift,args.chromium)
