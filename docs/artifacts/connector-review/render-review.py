from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.pagesizes import A4
from xml.sax.saxutils import escape
from pathlib import Path
import argparse
parser = argparse.ArgumentParser(description='Render the dated Melbourne connector review as a PDF.')
parser.add_argument('output', type=Path)
P = parser.parse_args().output
for name,file in [('DV','DejaVuSans'),('DVB','DejaVuSans-Bold')]:
    pdfmetrics.registerFont(TTFont(name,'/usr/share/fonts/truetype/dejavu/'+file+'.ttf'))
pdfmetrics.registerFontFamily('DV',normal='DV',bold='DVB')
c=canvas.Canvas(str(P),pagesize=A4)
c.setTitle('WAHA and OpenWA for Mitzvah Tanks | Connector review')
w,h=A4; left=44; width=w-88
ink='#172E38'; accent='#146A61'; second='#41555D'; line='#C9DAD7'
def col(a):return HexColor(a)
def para(txt,size=11.2,leading=16.4,color=ink,bold=False,after=7):
    global y
    o=Paragraph(txt,ParagraphStyle('p',fontName='DVB' if bold else 'DV',fontSize=size,leading=leading,textColor=col(color)))
    _,ph=o.wrap(width,1000);o.drawOn(c,left,y-ph);y-=ph+after
def section(name): 
    global y
    y-=5;para(escape(name),13.2,17,accent,True,5)
def item(label,txt):para('<b>'+escape(label)+'.</b> '+escape(txt),11.1,16.4)
def links(parts):
    ss=' &nbsp;·&nbsp; '.join('<link href="'+escape(url,{'"':'&quot;'})+'" color="#146A61"><u>'+escape(name)+'</u></link>' for name,url in parts)
    para(ss,9.0,13.4,accent,after=7)
def page(n,category,title,subtitle):
    global y
    if n>1:c.showPage()
    c.setFillColor(col(accent));c.rect(0,h-8,w,8,fill=1,stroke=0)
    c.setFillColor(col(second));c.setFont('DVB',8.2);c.drawString(left,h-39,'MITZVAH TANKS  /  MELBOURNE')
    c.setFont('DV',8.2);c.drawRightString(w-left,h-39,'3 DECEMBER 2026  •  TECHNICAL REVIEW')
    y=h-74
    para(category.upper(),9.4,13,accent,True,6)
    para(title,23.5,29,ink,True,10)
    para(subtitle,11.4,16.8,second,False,13)
    c.setStrokeColor(col(line));c.line(left,y+3,w-left,y+3);y-=9
    c.line(left,42,w-left,42);c.setFillColor(col(second));c.setFont('DV',8.2);c.drawString(left,28,'WhatsApp invitations, pickup reminders and replies');c.drawRightString(w-left,28,str(n)+' / 5')
def end():
    if y<51:raise Exception('Overflow '+str(y))
    print('Bottom margin',round(y))
wa='https://github.com/devlikeapro/waha/blob/985aa2de9cadd2eb9320418b669da98ed69fba30/'
ow='https://github.com/open-wa/wa-automate-nodejs/blob/ce140547966c343a51bfb4b2bf7ba1575fa2237d/'
project='https://github.com/BAS-More/Mitzvah-Tanks/blob/main/'
page(1,'Decision','WAHA and OpenWA for the parade','Can the organiser reliably send an invitation or pickup reminder and know whether the volunteer received it?')
section('Recommendation')
para('Start with <b>WAHA for a two-phone pilot</b>, after restoring certificate checks and making reminder status survive a restart. It has no connector licence fee, including the features formerly sold as WAHA Plus. Keep manual sending available for the parade until the pilot passes.')
para('<b>OpenWA 5.15.0 is a reasonable second choice</b> if volunteers message the sending number first. Ordinary messages to existing chats are free. Starting a new chat from the app needs a paid licence assigned to the sending number. A fixed AUD price and additional hosting cost were not verified.')
section('What happened to the original research')
para('The earlier comparison was reported in the 2 December “Look Up Mitzva Tanks” conversation. The last recoverable update after the whole-code request described a targeted review: ten WAHA source checks and five simulated OpenWA sender/API checks. Those are historical statements. A completed standalone whole-code report from that session could not be located.')
para('The project checklist recorded a separate result for <b>rmyndharis/OpenWA 0.34.0</b>. Its original test logs are recoverable. The similarly named <b>open-wa/wa-automate-nodejs 5.15.0</b> is the product in the earlier WAHA comparison. Findings and test counts belong to their respective projects.')
links([('Original project checklist',project+'app/checklist.md'),('Original architecture',project+'docs/Mitzvah_Tank_Architecture.md'),('WAHA pricing', 'https://waha.devlike.pro/docs/how-to/waha-plus/'),('OpenWA licensed features','https://openwa.dev/docs/licensing/licensed-features')])
section('What remains outside the evidence')
para('The tagged public code, release records, package metadata and older test logs establish the findings below. No result establishes that either connector delivered a parade message to a real phone or recovered a real linked session. Private runtime components and upstream account restrictions limit what a code review can establish.')
end()
page(2,'Connector review','WAHA 2026.11.1','A self-hosted HTTP service. An organiser links a dedicated sending account once. The parade server can then request a text and receive replies and delivery events.')
item('Advantages','Free Apache-2.0 core, multiple sessions, selectable engines, session-scoped API permissions and optional signed callbacks. The release notes include fixes for empty acknowledgement IDs, stuck connections and pending group-message states. The maintainer suggests two vCPUs and 4 GB RAM for one session. Actual spare host capacity is unmeasured.')
section('Issues and remedies')
item('Fix before external callbacks or media','The webhook sender and shared download helper accept invalid HTTPS certificates in both the earlier 2026.10.1 review and the 2026.11.1 source. Restore certificate and hostname validation, use a trusted CA, limit outbound destinations and verify that a certificate error stops delivery. Message signing alone cannot keep an intercepted request private.')
item('Retain events across interruptions','Callbacks retry but the sender path has no durable backlog. A restart can lose an event, and a retry can deliver it twice. Use a persistent reminder ledger, reject duplicate event IDs and reconcile outstanding messages after restart. Choose and test one engine; engines implement receipts differently.')
item('Keep volunteer data private','Use explicit credentials, turn off QR logging, restrict log access and keep the dashboard private. Generated credentials can appear in startup logs. Disable automatic media downloads and outbound link previews for the text pilot. Grant the app access to its sending session only. Enforce permitted volunteer recipients inside the parade app.')
item('Control the release actually run','Mount session storage so pairing survives a restart. Pin the selected engine image by digest. The release smoke test checks the version endpoint. External browser, dashboard or engine assets and mutable build inputs still require an inventory of the deployed image.')
links([('Tagged release','https://github.com/devlikeapro/waha/releases/tag/2026.11.1'),('Webhook sender',wa+'src/modules/waha-webhook/WebhookPlugin.sender.ts'),('Media fetch',wa+'src/utils/fetch.ts'),('Auth defaults',wa+'src/core/auth/config.ts'),('Release smoke test',wa+'tests/smoke/goss.yaml'),('Storage','https://waha.devlike.pro/docs/how-to/storages/'),('Hardware FAQ','https://waha.devlike.pro/docs/overview/faq/')])
end()
page(3,'Connector review','OpenWA 5.15.0','The open-wa/wa-automate-nodejs SDK and API provide a linked WhatsApp session, messaging, callbacks and optional durable storage.')
item('Advantages','Existing-chat reminders can run without a licence. The SDK distinguishes an uncertain send from a confirmed submission, which helps prevent duplicate reminders. Session files use restrictive file permissions and atomic writes. Optional SQLite storage can preserve pending webhook deliveries.')
section('Issues and remedies')
item('First invitation','Assume a new volunteer has no existing chat. The app needs a licence to initiate that chat, or the volunteer can start it by messaging the parade number. Settle that choice before selecting the connector. Hosting is separate from licensing.')
item('Runtime updates and privacy','The runtime obtains browser patches over the network, so a pinned npm version does not fix every executable byte. The public tree excludes some original browser-runtime implementation. During licence validation, the reviewed request sends the sender’s phone number, key and software/device metadata. We saw no volunteer contact list or chat body in that request. Review runtime changes on a test number and control update destinations.')
item('Reply durability and access','The default callback queue lives in memory. Enable its SQLite journal, restrict access to the stored event bodies and set retention. The outgoing plug-in supports a custom secret header over verified TLS. It does not provide native HMAC signatures in this release. Keep control and diagnostic routes private and supply a unique session encryption key.')
item('Image dependency depends on installation','The tagged workspace locks image-size 2.1.0, outside the affected range for CVE-2025-71330. A normal npm installation can instead resolve 1.0.0 through the session-sync dependency chain. Inspect the installed lockfile, enforce a compatible fixed version and test the resulting build. Reachability from an ordinary text reminder is unverified.')
links([('Release','https://github.com/open-wa/wa-automate-nodejs/releases/tag/v5.15.0'),('Runtime and licensing',ow+'packages/core/src/transport/Transport.ts'),('Webhook plug-in',ow+'integrations/webhook/README.md'),('Workspace lock',ow+'pnpm-lock.yaml'),('Published dependency','https://registry.npmjs.org/datauri/4.1.0'),('Dependency advisory','https://github.com/advisories/GHSA-w3rx-r6r6-pgpr')])
end()
page(4,'Evidence and coverage','What the reviews established','The source trees, the published packages and the app running with real volunteers are three different things to verify.')
section('Public code and build coverage')
para('WAHA tag 2026.11.1, commit 985aa2d, contains 793 tracked files. OpenWA tag v5.15.0, commit ce14054, contains 2,591. Both full trees were inventoried. A pattern scan covered 750 and 1,001 source, configuration and build files respectively. Reviewers traced authentication, session secrets, media, network callbacks, retry and receipt handling, licensing, builds and CI. This is risk-based review of public code. It does not establish a manual line-by-line audit of every file.')
section('Dependency review')
para('We submitted public package names and versions from both source lockfiles to the npm advisory service, checked its reported version ranges locally and deduplicated advisory IDs per project. WAHA had 1,407 package/version pairs and 276 advisory matches across 51 names (8 critical, 126 high, 116 moderate, 26 low). OpenWA had 1,899 pairs and 21 matches across three names (1 critical, 19 high, 1 moderate).')
para('These totals include development and optional packages; they do not measure exposure of the running service. They exclude some Git-sourced dependencies, externally downloaded engines, browser assets and OS packages. Classify matches by the chosen runtime, update reachable dependencies and scan the final artifact before hosting. Do not rank the products by raw totals.')
para('The published OpenWA 5.15.0 SDK, core and API tarballs matched the registry’s SHA-512 hashes. They had no bundled dependency lock. Matching registry hashes verifies the download, but does not establish source-to-binary equivalence. WAHA registry tags and image digests were identified; their contents were not executed or independently matched to source.')
section('Where the 20 tests came from')
para('For <b>rmyndharis/OpenWA 0.34.0</b>, commit 89ef2e3, the original logs show 13 duplicate-send/retry unit tests and seven selected local integration tests passed; 41 integration cases were filtered out. The harness used a real local HTTP server and database, a simulated WhatsApp engine and a local receiver for signed callbacks. It did not exercise real phones, group delivery or relinking. These are separate from the five historical simulated checks attributed to OpenWA 5.15.0.')
links([('WAHA build',wa+'Dockerfile'),('OpenWA release workflow',ow+'.github/workflows/release.yml'),('Public code boundaries',ow+'AGENTS.md'),('Separate 0.34.0 project','https://github.com/rmyndharis/OpenWA/releases/tag/v0.34.0')])
end()
page(5,'Field verification','What qualifies a connector for the parade','Use a dedicated sending number and a consenting second phone. A passing result needs observable delivery, a captured reply and recovery after a disruption.')
item('1  First-time volunteer','Send one invitation to the second number with no existing chat. Verify the invitation appears once on that phone and its link opens the browser app. After sign-in, confirm the app displays only that person’s assigned role. Record licensing or first-contact restrictions separately.')
item('2  Receipt and acceptance','Test an existing chat and, if group updates are required, a small test group. Record submission, device delivery and volunteer acceptance separately. A message ID only establishes submission. Verify a reply on the sender’s side and correlate it with the correct volunteer and assignment.')
item('3  Outage and restart','Take the receiving phone offline, restore connectivity, then separately restart the connector while a reminder or reply is pending. Verify one copy arrives, the receipt and reply reconcile, and the linked account returns. If a QR relink is required, record recovery time.')
item('4  Changed assignment','Move the pickup time, then cancel or reassign the shift. Only the current volunteer and time should receive the active reminder. Repeated callbacks must not create duplicate confirmations. An uncertain send should appear for organiser review.')
item('5  Operational fallback','If the account disconnects, delivery stays unknown or a volunteer has not accepted by the handover deadline, show the organiser the unresolved name and time. Preserve the existing copy-and-send draft and phone contact route. Account restrictions and upstream protocol changes remain outside either connector’s control.')
section('Go-live decision')
para('The fixable items belong to the app or the connector deployment: certificate validation, credential storage, callback authentication, persistent event handling, duplicate prevention and build pinning. Admission to live use still depends on the handset run, matching the deployed build to the reviewed release, and observing whether the chosen number remains usable.')
links([('WAHA acknowledgement events','https://waha.devlike.pro/docs/how-to/events/'),('Historical first-contact failure report','https://github.com/devlikeapro/waha/issues/2118'),('OpenWA webhook durability','https://openwa.dev/docs/guides/receive-webhooks'),('Project handover checklist',project+'app/checklist.md')])
end()
c.save()
