"""Render the two live eye plots and measured bit counts for the README."""
import argparse
import json
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

edge = Path(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
if not edge.is_file():
    raise FileNotFoundError('Microsoft Edge is required')
parser = argparse.ArgumentParser()
parser.add_argument('--page',type=Path,default=Path('docs/index.html'))
parser.add_argument('--out',type=Path,default=Path('docs/overview.png'))
args = parser.parse_args()
result = json.loads(subprocess.check_output(['node','tools/lab.mjs','run','backplane']))
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(edge),headless=True)
    page = browser.new_page(offline=True,viewport=dict(width=1440,height=950),device_scale_factor=1.5)
    page.goto(args.page.resolve().as_uri()+'?lang=en#eye')
    page.wait_for_function("()=>document.documentElement.dataset.ready==='yes'")
    assert page.locator('#details tbody tr').first.locator('td').first.inner_text().replace(',','')==str(result['adc']['bitErrors'])
    page.add_style_tag(content="""
        #root canvas { width:672px!important; height:325px!important }
        #cover { width:1440px; height:540px; color:#20262c; background:#fff;
                 position:fixed; top:0; left:0; z-index:300; padding:30px 48px 0;
                 font-family:Cambria,serif; pointer-events:none }
        #cover .mast, #cover .titles, #cover .labels, #cover .data { display:flex; align-items:center }
        #cover .mast { padding:0 8px 23px; border-bottom:1px solid #34505a; gap:17px }
        #cover .mast svg { width:43px; height:43px }
        #cover strong { font:italic 700 36px/1 Cambria,serif }
        #cover b { color:#194c73; font:600 19px Consolas; letter-spacing:.5px; padding:4px 0 0 9px }
        #cover .mast div { margin-left:auto; font:20px Consolas; color:#374550 }
        #cover .labels { justify-content:space-between; padding:14px 20px 10px 62px; width:672px }
        #cover h2 { font:600 27px "Segoe UI"; letter-spacing:-.35px; color:#20262c; margin:0 }
        #cover span { color:#49515e; font:20px Consolas }
        #cover em { color:#a53d24; font:700 27px Consolas }
        #cover .labels:last-child em { color:#194c73 }
        #cover canvas { width:672px; height:325px }
        #cover footer { text-align:center; color:#49515e; font:16px Consolas; margin-top:8px }
    """)
    page.evaluate("""r=>{
        const a=document.createElement('div'),n=x=>x.toLocaleString('en-US')
        a.id='cover'
        const label=(name,row)=>'<div class="labels"><h2>'+name+'</h2><span><em>'+n(row.bitErrors)+'</em> bit errors</span></div>'
        a.innerHTML='<div class="mast"><strong>LaneScope</strong><b>PAM4</b><div>'+
          r.config.rate+' GBd &nbsp; / &nbsp; '+r.config.length+' mm &nbsp; / &nbsp; '+r.config.pattern+' &nbsp; / &nbsp; '+n(r.payloadBits)+' bits</div></div>'+
          '<div class="titles">'+label('ADC',r.adc)+label('FFE + DFE',r.dfe)+'</div><div class="data"></div>'+
          '<footer>Same simulated link &nbsp; · &nbsp; 65 sampling phases &nbsp; · &nbsp; Density scaled per panel</footer>'
        a.firstElementChild.prepend(document.querySelector('.brand svg').cloneNode(true))
        document.body.append(a)
    }""",result)
    page.wait_for_function("()=>document.querySelector('#root canvas').width===1008")
    for tab in (1,0):
        page.locator(f'[data-plot="{tab}"]').evaluate('el=>el.click()')
        page.evaluate("""()=>{
            const live=document.querySelector('#root canvas')
            const chart=live.cloneNode()
            chart.getContext('2d').drawImage(live,0,0)
            document.querySelector('#cover .data').append(chart)
        }""")
    page.locator('#cover').screenshot(path=args.out)
    browser.close()
