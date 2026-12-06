"""Synthetic tests for the daily relay health check: no WhatsApp, WAHA, Worker or email contact."""
import time
import unittest

import health


class Problems(unittest.TestCase):
    def test_healthy_host_reports_nothing(self):
        self.assertEqual(health.problems('active','paired',set(),set(),0),[])

    def test_stopped_service_is_reported(self):
        self.assertEqual(health.problems('inactive','paired',set(),set(),0),['The relay service is inactive.'])

    def test_unpaired_link_asks_for_a_new_scan(self):
        found=health.problems('active','unpaired',set(),set(),0)
        self.assertEqual(len(found),1)
        self.assertIn('scan',found[0])

    def test_unreachable_site_or_waha_is_reported(self):
        found=health.problems('active','error: HttpFailure',set(),set(),0)
        self.assertEqual(found,['The relay cannot complete its check: error: HttpFailure.'])

    def test_events_waiting_on_both_reads_are_stuck(self):
        found=health.problems('active','paired',{'a','b'},{'a','b','c'},0)
        self.assertEqual(found,['2 incoming WhatsApp events have not reached the site.'])

    def test_events_cleared_between_reads_are_normal_traffic(self):
        self.assertEqual(health.problems('active','paired',{'a'},{'b'},0),[])

    def test_stale_sends_are_reported(self):
        self.assertEqual(health.problems('active','paired',set(),set(),3),['3 reminder sends are stuck for over an hour.'])


class Notify(unittest.TestCase):
    def test_whatsapp_is_used_first(self):
        sent=[]
        self.assertEqual(health.notify('x',lambda t:sent.append(('wa',t)),lambda s,t:sent.append(('mail',t))),'whatsapp')
        self.assertEqual(sent,[('wa','x')])

    def test_email_is_the_fallback_when_whatsapp_fails(self):
        sent=[]
        def broken(_):raise OSError('down')
        self.assertEqual(health.notify('x',broken,lambda s,t:sent.append(t)),'email')
        self.assertEqual(sent,['x'])

    def test_no_channel_left_is_reported(self):
        def broken(*_):raise OSError('down')
        self.assertEqual(health.notify('x',broken,broken),'none')

    def test_missing_email_channel_is_skipped(self):
        def broken(_):raise OSError('down')
        self.assertEqual(health.notify('x',broken,None),'none')


class AllClear(unittest.TestCase):
    def test_sunday_sends_the_weekly_all_clear(self):
        self.assertTrue(health.all_clear_due(time.strptime('2026-12-06','%Y-%m-%d'),False))

    def test_other_days_stay_quiet(self):
        self.assertFalse(health.all_clear_due(time.strptime('2026-12-07','%Y-%m-%d'),False))

    def test_forced_all_clear(self):
        self.assertTrue(health.all_clear_due(time.strptime('2026-12-07','%Y-%m-%d'),True))


class Run(unittest.TestCase):
    def checks(self,**over):
        base={'service':'active','link':'paired','pending':[set(),set()],'stale':0}
        base.update(over)
        pending=iter(base['pending'])
        return dict(service=lambda:base['service'],link=lambda:base['link'],pending=lambda:next(pending),
                    stale=lambda:base['stale'],wait=lambda:None)

    def test_problem_sends_an_alert_and_exits_1(self):
        sent=[]
        code=health.run(self.checks(service='failed'),lambda t:sent.append(t),None,time.strptime('2026-12-07','%Y-%m-%d'),False)
        self.assertEqual(code,1)
        self.assertIn('The relay service is failed.',sent[0])

    def test_healthy_weekday_sends_nothing(self):
        sent=[]
        code=health.run(self.checks(),lambda t:sent.append(t),None,time.strptime('2026-12-07','%Y-%m-%d'),False)
        self.assertEqual((code,sent),(0,[]))

    def test_healthy_sunday_sends_all_clear(self):
        sent=[]
        code=health.run(self.checks(),lambda t:sent.append(t),None,time.strptime('2026-12-06','%Y-%m-%d'),False)
        self.assertEqual(code,0)
        self.assertIn('all clear',sent[0])

    def test_recheck_waits_only_when_events_are_pending(self):
        waits=[]
        c=self.checks(pending=[{'a'},set()]);c['wait']=lambda:waits.append(1)
        health.run(c,lambda t:None,None,time.strptime('2026-12-07','%Y-%m-%d'),False)
        self.assertEqual(waits,[1])
        waits.clear();c=self.checks();c['wait']=lambda:waits.append(1)
        health.run(c,lambda t:None,None,time.strptime('2026-12-07','%Y-%m-%d'),False)
        self.assertEqual(waits,[])

    def test_crashing_check_is_reported_not_swallowed(self):
        sent=[]
        c=self.checks()
        def boom():raise RuntimeError('db locked')
        c['stale']=boom
        code=health.run(c,lambda t:sent.append(t),None,time.strptime('2026-12-07','%Y-%m-%d'),False)
        self.assertEqual(code,1)
        self.assertIn('RuntimeError',sent[0])


if __name__=='__main__':
    unittest.main()
