"""Exercise the real versioned worker, membership, roster, partner and stock routes on loopback."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from harness import server

BASE = '/api/v1/field/'


def setup_members(req, roles):
    assert req('owner', '/api/account/session')[0] == 200
    result = {}
    for name, role in roles.items():
        status, data = req(name, '/api/account/request', 'POST', {})
        assert status == 200, data
        member = data['account']
        status, data = req('owner', '/api/account/members/' + member['id'], 'PATCH',
                           {'status':'active','role':role,'version':member['version']})
        assert status == 200, data
        result[name] = member['id']
    return result


def exercise(req):
    accounts=setup_members(req, {'ari':'organiser','daniel':'driver','eli':'driver','noah':'driver',
                                 'mendel':'bochur','dovi':'bochur','standby':'bochur','outsider':'organiser'})
    def read(user,path='roster',expect=200):
        status, data=req(user,BASE+path)
        assert status==expect, (path,status,data)
        return data
    def change(user,action,route='roster',expect=None,**values):
        body={'action':action,'requestId':str(uuid4()),**values}
        status,data=req(user,BASE+route,'POST',body)
        assert status in (expect or (200,201)),(action,status,data)
        return data
    def get_shift(user,id):
        return next(s for s in read(user)['shifts'] if s['id']==id)
    def crew(user,action,id,**values):
        return change(user,action,shiftId=id,version=get_shift('owner',id)['version'],**values)
    def create_shift(tank,start,end,driver=None):
        return change('ari','createShift',tankId=tank,date='2026-12-03',start=start,end=end,driverId=driver,
                      pickup='Caulfield Park',destination='Carnegie',returnTo='Caulfield Park')['id']
    assert read('daniel')['shifts']==[] and not read('daniel')['members']
    tank=change('ari','createTank',name='Tank 01',seats=2,capacity=2)['id']
    other_tank=change('ari','createTank',name='Tank 02',seats=5,capacity=6)['id']
    s=create_shift(tank,'09:00','14:00',accounts['daniel'])
    s2=create_shift(other_tank,'10:00','15:00')
    assert read('eli')['shifts']==[]
    assert get_shift('daniel',s)['tankId']==tank
    assert change('outsider','assignDriver',shiftId=s,version=1,driverId=accounts['noah'],expect=(403,))['error']=='forbidden'
    assert change('ari','assignDriver',shiftId=s2,version=1,driverId=accounts['daniel'],expect=(409,))['error']=='driver_double_booked'
    crew('ari','assignCrew',s,memberId=accounts['mendel'],travel='ride')
    assert crew('ari','assignCrew',s,memberId=accounts['dovi'],travel='ride',expect=(409,))['error']=='no_passenger_seat'
    crew('ari','assignCrew',s,memberId=accounts['dovi'],travel='meet')
    crew('ari','assignCrew',s,memberId=accounts['standby'],travel='meet',standby=True)
    assert all(c['name']!='Example standby' for c in get_shift('daniel',s)['crew'])
    standby=get_shift('standby',s)
    assert [c['memberId'] for c in standby['crew']]==[accounts['standby']] and standby['driverName'] is None
    crew('daniel','acceptDriver',s)
    crew('mendel','acceptCrew',s,travel='ride')
    row=get_shift('mendel',s)
    assert row['driverStatus']=='accepted' and next(c['status'] for c in row['crew'] if c['memberId']==accounts['mendel'])=='accepted'
    assert read('outsider','fleet?shiftId='+s)['rights']['manageStock'] is False
    def fleet(user,action,**values):return change(user,action,route='fleet',shiftId=s,**values)
    item=fleet('ari','item',name='Menorah kits',unit='kits',qty=20)['id']
    data=read('ari','fleet?shiftId='+s)
    assert data['items'][0]['qty']==20
    count={'action':'count','requestId':str(uuid4()),'shiftId':s,'itemId':item,'qty':17,'version':1,'note':'Three kits previously distributed.'}
    def call_count(_):return req('daniel',BASE+'fleet','POST',count)
    with ThreadPoolExecutor(2) as pool: pairs=list(pool.map(call_count,range(2)))
    assert all(st in (200,201) for st,_ in pairs) and pairs[0][1]['id']==pairs[1][1]['id'],pairs
    data=read('ari','fleet?shiftId='+s)
    assert data['items'][0]['qty']==17 and data['items'][0]['version']==2
    counts=[e for e in data['events'] if e['type']=='count']
    assert len(counts)==1 and counts[0]['beforeQty']==20
    fleet('ari','reviewCount',eventId=counts[0]['id'],note='Confirmed with crew.')
    assert fleet('ari','reviewCount',eventId=counts[0]['id'],note='Repeat.',expect=(409,))['error']=='count_already_reviewed'
    fleet('ari','transfer',itemId=item,version=2,targetTank=other_tank,qty=4,note='Evening shift restock.')
    d1=read('ari','fleet?shiftId='+s);d2=read('ari','fleet?shiftId='+s2)
    assert (d1['items'][0]['qty'],d2['items'][0]['qty'])==(13,4)
    assert fleet('ari','transfer',itemId=item,version=2,targetTank=other_tank,qty=4,expect=(409,))['error']=='stock_changed'
    assert fleet('outsider','count',itemId=item,version=3,qty=40,expect=(403,))['error']=='forbidden'
    # A delegated stock counter can work only on the tank attached to their saved position.
    code,created=req('owner','/api/account/positions','POST',{'name':'Stock counter','baseRole':'organiser',
        'tank':tank,'grants':{'roster':'read:fleet','stock':'read:fleet','stocktake':'write:assigned','transfers':'write:assigned'}})
    assert code==201,created
    version=req('outsider','/api/account/session')[1]['account']['version']
    code,updated=req('owner','/api/account/members/'+accounts['outsider'],'PATCH',{'status':'active','positionId':created['position']['id'],'version':version})
    assert code==200,updated
    assert [t['id'] for t in read('outsider')['tanks']]==[tank]
    delegated=read('outsider','fleet?shiftId='+s)
    assert delegated['rights']['count'] and not delegated['rights']['manageStock'] and not delegated['targets']
    assert read('outsider','fleet?shiftId='+s2,404)['error']=='not_found'
    assert fleet('outsider','transfer',itemId=item,version=3,targetTank=other_tank,qty=1,expect=(403,))['error']=='forbidden'
    partner=fleet('owner','partner',type='hire_agency',name='Fictional Fleet Hire',contact='Dispatch desk')['id']
    assert fleet('owner','booking',partnerId=partner,**{'from':'2026-12-03','until':'2026-12-03'},expect=(409,))['error']=='existing_driver_missing_agency_approval'
    assert fleet('owner','agencyReview',partnerId=partner,driverId=accounts['daniel'],evidence='Fixture reference',
                 **{'from':'2026-12-03','until':'2026-12-03'},expect=(409,))['error']=='approved_licence_required'
    fleet('owner','booking',partnerId=partner,**{'from':'2027-01-03','until':'2027-01-04'})
    assert change('ari','createShift',tankId=tank,date='2027-01-04',start='11:00',end='13:00',pickup='A',destination='B',returnTo='A',
                  driverId=accounts['daniel'],expect=(409,))['error']=='agency_approval_required'
    crew('ari','addDriverOffer',s,driverId=accounts['eli'])
    crew('ari','addDriverOffer',s,driverId=accounts['noah'])
    assert read('eli','cover')['offers']==[]
    crew('daniel','cancelDriver',s)
    assert not read('daniel')['shifts'] and get_shift('ari',s)['coverState']=='offers_pending'
    offers=[read(d,'cover')['offers'][0] for d in ('eli','noah')]
    assert all(o['shiftId']==s for o in offers)
    def accept(pair):
        name,o=pair
        b={'action':'acceptOffer','requestId':str(uuid4()),'shiftId':s,'version':o['version']}
        return name,req(name,BASE+'roster','POST',b)
    with ThreadPoolExecutor(2) as pool:winners=list(pool.map(accept,zip(('eli','noah'),offers)))
    assert sorted(resp[0] for _,resp in winners)==[200,409],winners
    winner=next(name for name,resp in winners if resp[0]==200)
    assert get_shift(winner,s)['driverId']==accounts[winner]
    assert read('eli','cover')['offers']==[] and read('noah','cover')['offers']==[]
    crew(winner,'cancelDriver',s)
    remaining=next(d for d in ('eli','noah') if d!=winner)
    off=read(remaining,'cover')['offers'][0]
    change(remaining,'declineOffer',shiftId=s,version=off['version'])
    assert get_shift('ari',s)['coverState']=='escalated'
    assert read('mendel','cover',403)['error']=='forbidden'
    print('PASS signed-in roster, seat and role boundaries, standby cover, concurrent acceptance, escalation, stock retries and transfers, partner and hire gates')


if __name__=='__main__':
    with server(True) as (_,request):exercise(request)
