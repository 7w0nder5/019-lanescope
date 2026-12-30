"""Exercise user actions, not only URL fragments. Microsoft Edge, isolated and offline."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import sync_playwright
from sweep import EDGE, ensure

parser = argparse.ArgumentParser()
parser.add_argument('--page', type=Path, default=Path('docs/index.html'))
parser.add_argument('--output', type=Path, default=Path('out/flows.json'))
parser.add_argument('--archives', type=Path)
args = parser.parse_args()
entry = args.page.resolve().as_uri()
failures = []
stages = []


def browser_page(browser, width):
    page = browser.new_page(offline=True, viewport={'width': width, 'height': 906},
                            reduced_motion='reduce', accept_downloads=True)
    page.set_default_timeout(7000)
    page.on('pageerror', lambda e: failures.append(str(e)))
    page.on('request', lambda r: failures.append(r.url[:150]) if r.url.startswith(('https:', 'http:')) else None)
    page.on('console', lambda m: failures.append(m.text[:150]) if m.type == 'error' else None)
    page.goto(entry+'#eye')
    ensure(page, 'eye')
    return page


def action(page, name, scope=''):
    page.locator(scope+f' [data-do="{name}"]:visible').first.click()


def checkpoint(text):
    assert not failures, failures
    stages.append(text)
    print(text, flush=True)


def download(page, name):
    action(page, 'save')
    with page.expect_download(timeout=12000) as info:
        action(page, name, '#dialog')
    return info.value.path().read_bytes()


def upload(page, kind, name, data):
    page.locator(f'#dialog [data-file="{kind}"]').set_input_files(
        {'name': name, 'mimeType': 'application/octet-stream', 'buffer': data})
    page.locator('#dialog').wait_for(state='hidden')
    ensure(page, 'eye')


def exercise(page, temp):
    exports = {k: download(page, k) for k in
               ['config','image','csv','table','wire','capture','sweep','taps','report','results']}
    assert exports['image'].startswith(b'\x89PNG\r\n\x1a\n')
    assert b'data:image/png;base64,' in exports['report']
    assert b'<script' not in exports['report']
    assert min(len(exports[k]) for k in ['csv','table']) > 40
    settings = json.loads(exports['config'])
    folder = temp / 'cli'
    cli = json.loads(subprocess.check_output(['node', 'tools/lab.mjs', 'run', 'backplane', '--out', str(folder)]))
    for key, name in [('config','project.json'),('capture','capture.lsc'),('taps','taps.json'),
                      ('sweep','sweep.s2p'),('wire','wire.csv')]:
        if key in ('sweep','wire'):
            # Compare individual numeric values across JS runtimes.
            first = exports[key].decode().splitlines()
            second = (folder/name).read_text(encoding='utf8').splitlines()
            assert len(first) == len(second)
            for a, b in zip(first, second):
                if a == b:
                    continue
                x, y = [list(map(float, r.replace(',', ' ').split())) for r in (a,b)]
                assert len(x) == len(y) and all(abs(m-n) < 1e-10 for m,n in zip(x,y))
        elif key == 'taps':
            a = json.loads(exports[key])
            b = json.loads((folder/name).read_bytes())
            assert a['hardware'] == b['hardware']
            for tap in ['forward','feedback']:
                x, y = a['receiver'][tap], b['receiver'][tap]
                assert len(x) == len(y) and all(abs(m-n)<1e-10 for m,n in zip(x,y))
        else:
            assert exports[key] == (folder/name).read_bytes(), key
    result = json.loads(exports['results'])
    assert result['config'] == settings['settings'] == cli['config']
    for detector in ['dfe','linear','adc']:
        assert result[detector]['bitErrors'] == cli[detector]['bitErrors']
    checkpoint('Ten download types and CLI parity')

    # Receiver tabs must switch both visible and exported readings.
    original_samples = exports['csv']
    action(page, 'bins')
    assert page.locator('[data-do="bins"]').get_attribute('aria-pressed') == 'true'
    assert download(page, 'csv') == original_samples
    assert download(page, 'image') != exports['image']
    action(page, 'bins')
    for view in ('eye', 'mask', 'contour'):
        page.evaluate('id=>{location.hash=id}', view)
        ensure(page, view)
        for i, detector in enumerate(['dfe', 'adc', 'linear']):
            page.locator(f'[data-plot="{i}"]').evaluate('b=>b.click()')
            row = page.locator('#details tr[aria-current="true"]')
            assert row.locator('th').inner_text() == ['FFE + DFE', 'ADC', 'FFE'][i]
            if view == 'mask':
                hits = int(page.locator('#metrics strong').first.inner_text().replace(',', ''))
                assert int(row.locator('td').last.inner_text()) == hits
            else:
                errors = result[detector]['bitErrors']
                assert int(page.locator('#metrics strong').nth(1).inner_text()) == errors
                assert row.locator('td').nth(1).inner_text() == page.locator('#metrics strong').first.inner_text()
                assert f'<b>{errors} /'.encode() in download(page, 'report')
    page.evaluate("()=>{location.hash='eye'}")
    ensure(page, 'eye')
    checkpoint('Raw density bins and synchronized receiver readouts, table rows and HTML reports')

    action(page, 'compare', '.view-actions')
    length = page.locator('input[type=number][data-key=length]')
    length.fill('180')
    length.press('Enter')
    ensure(page, 'eye')
    assert 'Δ BER' in page.locator('#baseline').inner_text()
    assert json.loads(download(page, 'results'))['config']['length'] == 180
    action(page, 'restore')
    ensure(page, 'eye')
    assert exports['config'] == download(page, 'config')
    action(page, 'compare', '#baseline')
    assert not page.locator('#baseline').is_visible()
    length.fill('-8')
    length.press('Enter')
    assert length.input_value() == str(cli['config']['length'])
    page.locator('input[type=range][data-key=length]').press('ArrowRight')
    ensure(page, 'eye')
    assert int(length.input_value()) == cli['config']['length']+1
    page.locator('[data-key=dfe]').select_option('0')
    ensure(page, 'eye')
    assert json.loads(download(page, 'results'))['config']['dfe'] == 0
    action(page, 'reset')
    ensure(page, 'eye')
    assert exports['config'] == download(page, 'config')
    checkpoint('Snapshot, restore, invalid entry, slider, choices and reset')

    action(page, 'lang')
    ensure(page, 'eye')
    assert page.locator('html').get_attribute('lang') == 'en'
    action(page, 'expand')
    assert 'expanded' in page.locator('body').get_attribute('class')
    page.keyboard.press('Escape')
    assert not page.locator('body.expanded').count()
    page.locator('canvas').click()
    assert page.locator('.probe').is_visible()
    page.keyboard.press('Escape')
    action(page, 'help')
    assert page.locator('#dialog li').count() >= 4
    page.keyboard.press('Escape')
    page.locator('body').click(position={'x':1,'y':1})
    page.keyboard.press('/')
    search = page.locator('#search')
    search.fill('zzzz-no-hits')
    search.press('Enter')
    assert search.is_visible() and page.locator('#matches').inner_text() == 'No matches'
    search.fill('')
    search.press('ArrowUp')
    assert page.locator('.picker-list button').last.evaluate("el=>el.classList.contains('chosen')")
    search.press('ArrowDown')
    assert page.locator('.picker-list button').first.evaluate("el=>el.classList.contains('chosen')")
    search.fill('留出 tuning')
    assert page.locator('.picker-list .chosen').get_attribute('data-view') == 'optimize'
    page.locator('#search').fill('optimize')
    page.locator('#search').press('Enter')
    ensure(page, 'optimize')
    action(page, 'apply')
    ensure(page, 'optimize')
    fit = json.loads(download(page, 'config'))['settings']
    chosen = json.loads(subprocess.check_output(['node','tools/lab.mjs','run','backplane','--tune']))['holdout']['selected']
    assert (fit['ffe'],fit['dfe']) == (chosen['ffe'],chosen['dfe'])
    page.go_back()
    ensure(page, 'eye')
    checkpoint('Language, cursor, focus, help, search, holdout apply and history')

    action(page, 'open')
    page.locator('#dialog [data-file=project]').set_input_files(
        {'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
    page.locator('#dialog [role=alert]').wait_for()
    upload(page, 'project','restore.json',exports['config'])
    assert exports['config'] == download(page, 'config')
    action(page, 'open')
    upload(page, 's2p','board.s2p',exports['sweep'])
    assert length.is_disabled() and json.loads(download(page,'results'))['measured']
    page.evaluate("()=>{location.hash='pairs'}")
    ensure(page, 'pairs')
    assert not page.locator('[data-do="compare"]').is_visible()
    assert not page.locator('#controls [data-key]').count()
    assert 'board.s2p' not in page.locator('#controls').inner_text()
    record = json.loads(download(page, 'results'))
    assert record['kind']=='validation' and record['instrument']=='pairs'
    assert 'config' not in record and 'measured' not in record
    assert record['options']=={'formatA':12,'formatB':14}
    assert record['archive']['contrast']['difference']==-1355408
    assert len(record['detail']['rows'])==4
    report = download(page, 'report')
    assert b'board.s2p' not in report and b'precision.csv.gz' in report
    action(page,'save')
    assert not page.locator('#dialog [data-do="wire"]').count()
    page.keyboard.press('Escape')
    page.locator('#controls [data-view="eye"]').click()
    ensure(page, 'eye')
    assert 'board.s2p' in page.locator('.preset strong').inner_text()
    assert json.loads(download(page,'results'))['measured']
    checkpoint('Validation exports exclude the active board and preserve the live workspace')
    action(page, 'open')
    upload(page, 's2p','corrupt.s2p',b'invalid')
    assert 'board.s2p' in page.locator('.preset strong').inner_text()
    assert json.loads(download(page,'results'))['measured']
    action(page, 'open')
    action(page, 'disconnect')
    ensure(page, 'eye')
    assert length.is_enabled() and not json.loads(download(page,'results'))['measured']
    checkpoint('JSON and S2P import, rollback after parse error, disconnect')

    if args.archives:
        sources = json.loads(Path('validation/measurements/results.json').read_bytes())
        runs = json.loads(Path('validation/measurements/replays.json').read_bytes())
        for key in ('board','cable'):
            case = next(r for r in runs['paths'] if r['source']==key)
            path = args.archives/sources[key]['archive']
            assert sha256(path.read_bytes()).hexdigest() == sources[key]['sha256']
            with ZipFile(path) as archive:
                network = archive.read(case['file'])
            project = json.loads(exports['config'])
            project['settings'].update(runs['settings'][key])
            action(page,'open')
            upload(page,'project','receiver.json',json.dumps(project).encode())
            action(page,'open')
            page.locator('#pairs').select_option('13|24')
            upload(page,'s4p',case['file'],network)
            results = json.loads(download(page,'results'))
            assert results['measured'] and abs(case['lossDb']-results['lossDb'])<1e-9
            for detector in ['adc','linear','dfe']:
                assert results[detector]['bitErrors']==case[detector]
            checkpoint('External S4P reproduction '+key)

    page.evaluate("()=>{location.hash='contrast'}")
    ensure(page,'contrast')
    for k,value in [('ctleBand','1'),('adcBand','0'),('rjBand','1')]:
        page.locator(f'[data-option="{k}"]').select_option(value)
        ensure(page,'contrast')
    assert page.locator('#metrics strong').first.inner_text()=='16,384'
    assert page.locator('#details tbody tr').count()==17
    checkpoint('Filter paired differences down to 16 individual strata')
    page.evaluate("()=>{location.hash='tie'}")
    ensure(page,'tie')
    assert page.locator('#metrics strong').nth(2).inner_text()=='0'
    shift = page.locator('[data-option="tieChange"]')
    shift.fill('0.1')
    shift.press('Tab')
    ensure(page,'tie')
    assert page.locator('#metrics strong').last.inner_text()=='B'
    page.locator('[data-option="tieIndex"]').select_option('1476')
    ensure(page,'tie')
    assert page.locator('#metrics strong').last.inner_text()=='A'
    checkpoint('Break an exact Viterbi tie by changing one observation')
    page.evaluate("()=>{location.hash='precision'}")
    ensure(page,'precision')
    for key,total in [('selection','131,072'),('all','262,144'),('holdout','131,072')]:
        page.locator('[data-option="precisionSplit"]').select_option(key)
        ensure(page,'precision')
        assert page.locator('#metrics strong').first.inner_text()==total
        assert page.locator('#details tbody tr').count()==6
    checkpoint('Select, pool and evaluate six RTL coefficient formats')
    page.evaluate("()=>{location.hash='pairs'}")
    ensure(page,'pairs')
    difference = page.locator('#metrics strong').nth(1)
    assert difference.inner_text() == '-1,355,408'
    assert page.locator('#details tbody tr').count() == 4
    for key,value,expected in [('formatB','12','0'),('formatA','14','1,355,408'),('formatA','10','157')]:
        page.locator(f'[data-option="{key}"]').select_option(value)
        ensure(page,'pairs')
        assert difference.inner_text() == expected
    assert page.url.endswith('#pairs?formatA=10&formatB=12')
    checkpoint('Reverse RTL contrasts and compare matched clipping groups')
    page.evaluate("()=>{location.hash='replay'}")
    ensure(page,'replay')
    number = page.locator('[data-option=channel]')
    number.fill('131071')
    number.press('Enter')
    ensure(page,'replay')
    page.locator('[data-option=replica]').select_option('1')
    ensure(page,'replay')
    action(page,'apply')
    ensure(page,'compare')
    sample = json.loads(subprocess.check_output(['node','tools/lab.mjs','trial','131071','1']))
    assert sample['config']==json.loads(download(page,'config'))['settings']
    displayed = json.loads(download(page,'results'))
    assert not displayed['measured'] and displayed['dfe']['bitErrors']==sample['record']['dfe']
    checkpoint('Restore the last channel and second payload of the paired study')
    page.evaluate("()=>{location.hash='trace'}")
    ensure(page,'trace')
    page.locator('#control-group').select_option('0')
    page.locator('[data-key=count]').select_option('16384')
    ensure(page,'trace')
    marker = page.locator('[data-option=symbol]')
    marker.fill('16383')
    marker.press('Enter')
    ensure(page,'trace')
    page.locator('[data-key=count]').select_option('2048')
    ensure(page,'trace')
    assert marker.input_value()=='2047'
    checkpoint('Keep the selected symbol in range after shrinking the payload')
    recipes = json.loads(subprocess.check_output(['node','--input-type=module','-e',
        "import {PRESETS} from './src/presets.mjs';console.log(JSON.stringify(PRESETS))"]))
    for r in recipes:
        action(page,'presets')
        page.locator(f'[data-preset="{r["id"]}"]').click()
        ensure(page,r['view'])
        assert page.locator('.preset strong').inner_text()==r['en']
        assert 'NaN' not in page.locator('#metrics').inner_text()
    checkpoint(f'All {len(recipes)} experiments from the picker')
    return {k:len(v) for k,v in exports.items()}


def mobile(page):
    action(page,'nav')
    page.locator('nav [data-view=compare]').click()
    ensure(page,'compare')
    action(page,'controls')
    page.locator('#control-group').select_option('0')
    page.locator('[data-key=pattern]').select_option('IID')
    ensure(page,'compare')
    action(page,'dismiss','#controls')
    saved = json.loads(download(page,'config'))
    assert saved['settings']['pattern']=='IID'
    action(page,'controls')
    action(page,'presets')
    page.locator('#search').fill('jump')
    page.locator('#search').press('Enter')
    ensure(page,'compare')
    assert json.loads(download(page,'config'))['settings']['length']==65
    assert page.url.endswith('#jump/compare')
    page.reload()
    ensure(page,'compare')
    assert json.loads(download(page,'config'))['settings']['length']==65
    checkpoint('Mobile drawers, navigation, transmitter and preset search')


def direct_links(page):
    for fragment,view,selectors in [
        ('pairs?formatA=10&formatB=12','pairs',{'formatA':'10','formatB':'12'}),
        ('transfer?channel=767','transfer',{'channel':'767'}),
        ('replay?channel=50895&replica=0','replay',{'channel':'50895','replica':'0'})]:
        page.goto(entry+'?lang=en#'+fragment)
        ensure(page,view)
        page.reload()
        ensure(page,view)
        assert page.locator('html').get_attribute('lang')=='en'
        for name,value in selectors.items():
            assert page.locator(f'[data-option="{name}"]').input_value()==value
        if view=='transfer':
            saved = json.loads(download(page, 'results'))['archive']
            cli = json.loads(subprocess.check_output(['node','tools/lab.mjs','transfer','767']))
            assert saved['report']==cli['report']
            assert saved['replay']['row']['id']==767
            for web_row,cli_row in zip(saved['replay']['row']['scores'],cli['replay']['row']['scores'],strict=True):
                assert all(abs(web_row[key]-cli_row[key])<1e-10 for key in ('gmi','brier'))
            checkpoint('Transfer replay on a held-out channel and exported GMI and Brier scores')
    page.goto(entry+'#replay?channel=131072')
    ensure(page,'eye')
    assert page.url.endswith('#eye')
    checkpoint('Open public experiment links, reload and reject an out-of-range channel')


with sync_playwright() as pw, TemporaryDirectory() as folder:
    if not EDGE.is_file():
        raise FileNotFoundError('Microsoft Edge required')
    browser = pw.chromium.launch(executable_path=str(EDGE),headless=True)
    page = browser_page(browser,1440)
    sizes = exercise(page, Path(folder))
    direct_links(page)
    page.close()
    mobile(browser_page(browser,390))
    record = dict(engine='Microsoft Edge',version=browser.version,offline=True,
                  sha256=sha256(args.page.read_bytes()).hexdigest(),stages=stages,
                  exportedBytes=sizes,errors=failures)
    browser.close()
args.output.write_text(json.dumps(record,indent=2)+'\n',encoding='utf8')
