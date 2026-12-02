"""Load the bundled account page and serve its shared field-home read fixtures."""
import os
from pathlib import Path
import subprocess


def built_account_page():
    root = Path(os.environ.get('MT_APP_ROOT', Path(__file__).resolve().parents[2]))
    source = """
        import worker from './dist/server/index.js';
        const response = await worker.fetch(new Request('https://mt-account.test/join'), {});
        if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
            throw new Error('Built Worker did not return account HTML from /join');
        }
        process.stdout.write(await response.text());
    """
    return subprocess.run(['node', '--input-type=module', '-e', source], cwd=root, check=True,
                          stdout=subprocess.PIPE, text=True).stdout


def fulfill_shared_account_request(route, path):
    if path == '/api/v1/community':
        route.fulfill(json={'name': 'Melbourne', 'timeZone': 'Australia/Melbourne', 'locale': 'en-AU',
                            'currency': 'AUD', 'cutoff': '16:30'})
        return True
    if path == '/api/v1/field/roster':
        route.fulfill(json={'shifts': [], 'tanks': [], 'members': [], 'canCreateTank': False})
        return True
    return False
