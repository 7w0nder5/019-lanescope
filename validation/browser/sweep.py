"""Run offline and only with Microsoft Edge. No user profile or browser fallback."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import time
from playwright.sync_api import sync_playwright

EDGE = Path(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
shots = {'eye', 'phase', 'contour', 'trace', 'smith', 'pulse', 'tdr', 'measured',
         'spectrum', 'convergence', 'sequence', 'coding', 'interleave', 'markov',
         'sensitivity', 'risk', 'field', 'endurance', 'study', 'cosim', 'replay', 'contrast', 'tie', 'precision', 'pairs'}

ready = """id=>document.documentElement.dataset.ready==='error'||(
  document.documentElement.dataset.view===id && document.documentElement.dataset.ready==='yes')"""
inspect = """() => {
  const canvas=document.querySelector('canvas'), el=document.documentElement
  const q=canvas.getBoundingClientRect()
  const g=canvas.getContext('2d')
  const px=g.getImageData(0,0,canvas.width,canvas.height).data
  let colors=0,light=0
  for(let i=0;i<px.length;i+=16){
    if(px[i+1]>85&&px[i+2]>65) colors++
    if(px[i]+px[i+1]+px[i+2]>385) light++
  }
  const metrics=document.querySelector('#metrics').innerText
  const overflow=Array.from(document.querySelectorAll('.metric, h1, .scope-bottom, .view-actions, #controls .setting'))
    .filter(e=>e.clientWidth>0 && e.scrollWidth>e.clientWidth+2).map(e=>e.textContent.slice(0,48))
  return {width:el.scrollWidth,canvas:[q.width,q.height],colors,light,overflow,
    labels:document.querySelectorAll('.metric').length,title:document.querySelector('h1').innerText,
    bad:/NaN|Infinity|undefined/.test(document.querySelector('#output').innerText),
    plots:document.querySelectorAll('[data-plot]').length,metrics}
}"""


def catalog():
    code = "import {VIEWS} from './web/catalog.mjs';console.log(JSON.stringify(VIEWS))"
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', code]))


def ensure(page, key):
    page.wait_for_function(ready, arg=key, timeout=24000)
    if page.locator('#alert').is_visible():
        raise AssertionError((key, page.locator('#alert').inner_text()))


def sweep(browser, args, views, width, height, lang):
    page = browser.new_page(viewport={'width': width, 'height': height}, offline=True, reduced_motion='reduce')
    page.set_default_timeout(8000)
    errors, external, overflow, readings = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)[:180]))
    page.on('console', lambda msg: errors.append(msg.text[:180]) if msg.type == 'error' else None)
    page.on('request', lambda req: external.append(req.url[:120]) if req.url.startswith(('http:', 'https:')) else None)
    page.goto(args.page.resolve().as_uri() + '?lang=' + lang + '#eye', wait_until='domcontentloaded')
    ensure(page, 'eye')
    for item in views:
        key = item['id']
        if key != 'eye':
            page.evaluate('id=>{location.hash=id}', key)
            ensure(page, key)
        values = page.evaluate(inspect)
        assert not values['bad'] and values['title'] == item[lang], (key, values)
        assert values['labels'] == 4 and values['plots'] >= 1, (key, values)
        assert values['width'] <= width and values['canvas'][0] > 215 and values['canvas'][1] > 200, (key, values)
        if values['overflow']:
            overflow.append([key, values['overflow']])
        if args.shots and ((width == 1440 and lang == 'zh' and key in shots) or
                           (width == 390 and lang == 'zh' and key in ('eye', 'markov')) or
                           (width == 1440 and lang == 'en' and key in ('eye', 'smith', 'study'))):
            args.shots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=args.shots / f'{key}-{lang}-{width}.png')
        for j in range(values['plots']):
            if j:
                page.locator(f'[data-plot="{j}"]').click()
                assert page.locator(f'[data-plot="{j}"]').get_attribute('aria-pressed') == 'true'
            r = page.evaluate(inspect) if j else values
            assert r['colors'] > 30 and r['light'] > 5, (key, j, r)
        page.locator('canvas').focus()
        page.keyboard.press('ArrowRight')
        assert page.locator('.probe').is_visible(), key
        page.keyboard.press('Escape')
        assert not page.locator('.probe').is_visible()
        readings.append(dict(id=key, plots=values['plots'], dimensions=values['canvas']))
        if errors or external:
            raise AssertionError((key, errors, external))
    page.close()
    print(lang, width, 'views', len(readings), 'plots', sum(r['plots'] for r in readings), 'overflow', overflow, flush=True)
    return dict(language=lang, viewport=[width,height], views=len(readings), plots=sum(r['plots'] for r in readings),
                errors=len(errors), externalRequests=len(external), overflows=overflow, checks=readings)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--page', type=Path, default=Path('docs/index.html'))
    parser.add_argument('--output', type=Path, default=Path('out/browser.json'))
    parser.add_argument('--shots', type=Path)
    parser.add_argument('--quick', action='store_true')
    args = parser.parse_args()
    if not EDGE.is_file():
        raise FileNotFoundError('Microsoft Edge desktop is required')
    views = catalog()
    turns = [(1440, 990, 'zh'), (390, 844, 'en'), (1440, 990, 'en'), (390, 844, 'zh')]
    start = time.monotonic()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(EDGE), headless=True)
        checks = [sweep(browser, args, views, *shape) for shape in (turns[:2] if args.quick else turns)]
        record = dict(engine='Microsoft Edge', version=browser.version, offline=True, seconds=time.monotonic()-start,
                      sha256=hashlib.sha256(args.page.read_bytes()).hexdigest(), runs=checks,
                      totalViews=sum(r['views'] for r in checks), totalPlots=sum(r['plots'] for r in checks))
        browser.close()
    args.output.write_text(json.dumps(record, indent=2, ensure_ascii=False)+'\n', encoding='utf8')
    assert not any(r['overflows'] for r in checks)


if __name__ == '__main__':
    main()
