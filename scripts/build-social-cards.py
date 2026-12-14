#!/usr/bin/env python3
"""Build checked-in social cards from lab defaults.
Requires Python with Pillow and Node.js. No network or credentials.
"""
import json
import os
from pathlib import Path
import subprocess
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
NAVY = '#0d2742'
TEAL = '#63d1c5'
MUTED = '#bdd0df'
WHITE = '#ffffff'

# Execute the same engines and default inputs as the public browser labs.
model_js = r"""
const F = require('./assets/ifrs17/model.js');
const S = require('./assets/sam-capital/model.js');
const D = require('./assets/sam-capital/data.js');
const C = require('./assets/cell-captive/model.js');
const f = F.project(); const s = S.computeScr(D.defaultConfig());
const c = C.simulate(C.DEFAULTS, {paths: 5000, seed: 20260101});
console.log(JSON.stringify({
  ifrs17: [{year:0, csm:f.initial.csm}, ...f.annual.map(r=>({year:r.year,csm:r.csmClose}))],
  capital: {standalone:s.sumCharges,bscr:s.bscr,scr:s.scr},
  cell: c.capitalRatioByYear
}));
"""
data = json.loads(subprocess.check_output(['node', '-e', model_js], cwd=ROOT, text=True))

def font(size, bold=False):
    candidates = [
        Path('/System/Library/Fonts/Supplemental') / ('Arial Bold.ttf' if bold else 'Arial.ttf'),
        Path('/usr/share/fonts/truetype/dejavu') / ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf'),
    ]
    if os.environ.get('HIRING_FONT_DIR'):
        candidates.insert(0, Path(os.environ['HIRING_FONT_DIR']) / ('Arial Bold.ttf' if bold else 'Arial.ttf'))
    for candidate in candidates:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size)
    raise RuntimeError('Install Arial/DejaVu Sans, or set HIRING_FONT_DIR to the Arial font directory.')


def card_base(kicker, title_lines, subtitle_lines):
    im = Image.new('RGB', (1200,630), NAVY)
    d = ImageDraw.Draw(im)
    d.rectangle((0,0,1200,9), fill=TEAL)
    d.text((56,54), 'NTANDO SITHOLE', font=font(23, True), fill=WHITE)
    d.text((56,132), kicker, font=font(21, True), fill=TEAL)
    y=178
    for line in title_lines:
        d.text((54,y), line, font=font(47,True), fill=WHITE)
        y+=56
    y=365
    for line in subtitle_lines:
        d.text((56,y), line, font=font(25), fill=MUTED)
        y+=34
    d.rounded_rectangle((594,88,1144,518), radius=18, fill='#15344d', outline='#31536c', width=1)
    d.line((56,548,1144,548), fill='#31536c', width=1)
    d.text((56,574), 'ntandosithole.com', font=font(22,True), fill=WHITE)
    d.text((1144,574), 'SYNTHETIC DATA · EDUCATIONAL LAB', font=font(18), fill=MUTED, anchor='ra')
    return im,d


def axes(d, ymax, ystep, xticks, label):
    left,top,right,bottom=666,174,1104,438
    d.text((626,117),label,font=font(23,True),fill=WHITE)
    for v in range(0,ymax+1,ystep):
        y=bottom-v/ymax*(bottom-top)
        d.line((left,y,right,y),fill='#31536c',width=1)
        d.text((left-15,y),str(v),font=font(20),fill=MUTED,anchor='rm')
    for i,lab in enumerate(xticks):
        x=left+i/max(1,len(xticks)-1)*(right-left)
        d.text((x,457),str(lab),font=font(20),fill=MUTED,anchor='mt')
    return left,top,right,bottom


def make_cards():
    out=ROOT/'assets/social'; out.mkdir(parents=True,exist_ok=True)
    im,d=card_base('VALUATIONS & REPORTING', ['IFRS 17','CSM roll-forward'], ['Project cash flows.','Trace assumption changes.','Reconcile the result.'])
    L,T,R,B=axes(d,16,4,[0,2,4,6,8,10],'CSM · R million')
    points=[(L+r['year']/10*(R-L),B-r['csm']/1e6/16*(B-T)) for r in data['ifrs17']]
    d.line(points,fill=TEAL,width=5)
    for x,y in points: d.ellipse((x-4,y-4,x+4,y+4),fill=TEAL)
    x=L+3/10*(R-L)
    d.line((x,T+7,x,B),fill='#e8c58c',width=2)
    d.text((x+12,T+15),'Year 3 unlock',font=font(20),fill='#e8c58c')
    d.text(((L+R)/2,490),'Projection year',font=font(18),fill=MUTED,anchor='mt')
    im.save(out/'ifrs17-csm.png',optimize=True)

    im,d=card_base('CAPITAL & RISK', ['SAM-style','capital aggregation'], ['Stress correlations.','Attribute diversification.','Challenge tail assumptions.'])
    L,T,R,B=axes(d,8000,2000,[],'Capital · R million')
    values=[data['capital'][k] for k in ['standalone','bscr','scr']]
    for i,(value,label) in enumerate(zip(values,['Stand-alone','BSCR','Total SCR'])):
        x=L+77+i*140; y=B-value/8000*(B-T)
        d.rounded_rectangle((x-36,y,x+36,B),radius=4,fill=[MUTED,TEAL,'#e8c58c'][i])
        d.text((x,y-28),f'{value:,.0f}',font=font(20,True),fill=WHITE,anchor='mt')
        d.text((x,457),label,font=font(18),fill=MUTED,anchor='mt')
    d.text(((L+R)/2,490),'Default illustrative calibration',font=font(18),fill=MUTED,anchor='mt')
    im.save(out/'sam-capital.png',optimize=True)

    im,d=card_base('CELL-CAPTIVE ECONOMICS', ['Profit share &','capital release'], ['Test reinsurance structures.','Trace claims uncertainty.','Apply capital gates.'])
    max_ratio=max(r['p95'] for r in data['cell'])
    ymax=max(200, int((max_ratio*100+49)//50)*50)
    L,T,R,B=axes(d,ymax,50,list(range(1,8)),'Cell capital / required capital · %')
    def pts(key):
        return [(L+(r['year']-1)/6*(R-L),B-r[key]*100/ymax*(B-T)) for r in data['cell']]
    d.polygon(pts('p95')+list(reversed(pts('p05'))),fill='#235e69')
    d.line(pts('p95'),fill='#438e98',width=2)
    d.line(pts('p05'),fill='#438e98',width=2)
    d.line(pts('p50'),fill=TEAL,width=5)
    y=B-100/ymax*(B-T)
    for x in range(L,R,12): d.line((x,y,min(R,x+6),y),fill='#e8c58c',width=2)
    d.text((L,490),'Median + 5th-95th band',font=font(18),fill=TEAL)
    d.text((R,490),'5,000 paths',font=font(18),fill=MUTED,anchor='rt')
    im.save(out/'cell-captive.png',optimize=True)


if __name__=='__main__':
    make_cards()
    print('3 social cards generated at 1200 x 630 from the lab default models.')
