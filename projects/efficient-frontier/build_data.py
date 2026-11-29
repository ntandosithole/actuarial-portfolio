"""Rebuild the pinned monthly sample and independent SciPy reference.
Run from the repository/bundle root: python projects/efficient-frontier/build_data.py
Requires numpy and scipy. Default uses the saved official source ZIPs; --refresh
explicitly downloads current revisions. Rebuild the source bundle after a refresh.
"""
from pathlib import Path
import csv, io, zipfile, json, hashlib, argparse
from urllib.request import urlopen
from datetime import datetime, timezone
import numpy as np
from scipy.optimize import minimize
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'assets/portfolio'
SOURCES=[('5_Industry_Portfolios_CSV.zip','https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/5_Industry_Portfolios_CSV.zip'),('F-F_Research_Data_Factors_CSV.zip','https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/F-F_Research_Data_Factors_CSV.zip')]

def block(name,marker):
    with zipfile.ZipFile(OUT/'source'/name) as z:
        text=z.read(z.namelist()[0]).decode('utf-8-sig')
    lines=text.splitlines(); start=next(i for i,line in enumerate(lines) if marker in line)+1
    if marker.startswith('Average'): start+=1  # skip column header
    records={}
    for fields in csv.reader(lines[start:]):
        if not fields or not fields[0].strip().isdigit() or len(fields[0].strip())!=6:break
        month=fields[0].strip(); values=[float(v) for v in fields[1:]]
        assert month not in records
        if '201501'<=month<='202512':
            assert len(values)==(5 if name.startswith('5_') else 4)
            assert all(np.isfinite(v) and v not in (-99.99,-999) for v in values)
            records[month]=[v/100 for v in values]
    return records,text.splitlines()[0]

def calculate(rows):
    train=[r for r in rows if r['date']<='2022-12']; X=np.array([r['returns'] for r in train])
    mu=X.mean(axis=0)*12; cov=np.cov(X,rowvar=False,ddof=1)*12
    rf=np.mean([r['rf'] for r in train])*12
    assert np.linalg.eigvalsh(cov).min()>0, 'Covariance must be positive definite.'
    references=[]
    for cap in [.4,.6,1.]:
        bounds=[(0,cap)]*5
        equality={'type':'eq','fun':lambda w:w.sum()-1,'jac':lambda w:np.ones(5)}
        def opt(fun,jac=None,constraints=None,start=None):
            res=minimize(fun,np.ones(5)/5 if start is None else start,jac=jac,bounds=bounds,constraints=constraints or [equality],method='SLSQP',options={'ftol':1e-13,'maxiter':2000})
            assert res.success,res.message
            assert abs(sum(res.x)-1)<1e-8 and min(res.x)>-1e-8 and max(res.x)<cap+1e-8
            return res.x
        var=lambda w:w@cov@w
        gmv=opt(var,lambda w:2*cov@w)
        extreme=np.zeros(5); left=1.
        for i in np.argsort(-mu): extreme[i]=min(cap,left);left-=extreme[i]
        frontier=[]
        for target in np.linspace(gmv@mu,extreme@mu,31):
            constraints=[equality,{'type':'eq','fun':lambda w,t=target:w@mu-t,'jac':lambda w:mu}]
            weight=opt(var,lambda w:2*cov@w,constraints,start=gmv)
            frontier.append({'target':float(target),'weights':weight.tolist(),'variance':float(var(weight))})
        sharpes=[]
        for cash in [rf,0.,.04,.06]:
            objective=lambda w:-(w@mu-cash)/np.sqrt(var(w))
            grad=lambda w:-mu/np.sqrt(var(w))+(w@mu-cash)*(cov@w)/var(w)**1.5
            weight=opt(objective,grad)
            sharpes.append({'rf':float(cash),'weights':weight.tolist(),'sharpe':float(-objective(weight))})
        references.append({'cap':cap,'gmv':gmv.tolist(),'frontier':frontier,'sharpes':sharpes})
    hold=[r for r in rows if r['date']>='2023-01']
    def performance(weights,cost):
        wealth=1.;path=[1.];net=[];turnover=1.
        for i,row in enumerate(hold):
            before=wealth
            if i==0:wealth*=1-cost/10000
            r=np.array(row['returns']);gross=float(weights@r);wealth*=1+gross
            drift=weights*(1+r)/(1+gross)
            if i<len(hold)-1:
                traded=float(np.abs(drift-weights).sum()/2);turnover+=traded
                wealth*=1-traded*cost/10000
            path.append(wealth);net.append(wealth/before-1)
        excess=np.array(net)-np.array([r['rf'] for r in hold])
        return {'wealth':wealth,'cagr':wealth**(12/len(hold))-1,'vol':float(np.std(net,ddof=1)*np.sqrt(12)), 'sharpe':float(np.mean(excess)/np.std(excess,ddof=1)*np.sqrt(12)), 'maxDrawdown':float(min(np.array(path)/np.maximum.accumulate(path)-1)),'turnover':turnover}
    default=references[1]
    evaluation=[{'name':name,'weights':w,'results':[{'cost':cost,**performance(np.array(w),cost)} for cost in [0,10,50]]} for name,w in [('optimal',default['sharpes'][0]['weights']),('gmv',default['gmv']),('equal',[.2]*5)]]
    return {'mu':mu.tolist(),'cov':cov.tolist(),'rf':float(rf),'trainingMonths':len(train),'references':references,'evaluation':evaluation}

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--refresh',action='store_true');args=parser.parse_args()
    if args.refresh:
        for name,url in SOURCES:(OUT/'source'/name).write_bytes(urlopen(url,timeout=60).read())
    sectors,description=block(SOURCES[0][0],'Average Value Weighted Returns -- Monthly')
    factors,_=block(SOURCES[1][0],',Mkt-RF,SMB,HML,RF')
    expected=[f'{y}{m:02d}' for y in range(2015,2026) for m in range(1,13)]
    assert list(sectors)==expected and list(factors)==expected,'Missing, repeated or misaligned month.'
    rows=[{'date':k[:4]+'-'+k[4:],'returns':sectors[k],'rf':factors[k][3]} for k in expected]
    assert all(v>-1 for r in rows for v in r['returns'])
    data={'assets':[{'id':i,'name':n} for i,n in zip(['Cnsmr','Manuf','HiTec','Hlth','Other'],['Consumer','Manufacturing','High technology','Health','Other industries'])],
          'training':['2015-01','2022-12'],'evaluation':['2023-01','2025-12'],'currency':'USD','rows':rows}
    (OUT/'monthly-returns.json').write_text(json.dumps(data,indent=2)+'\n')
    (OUT/'data.js').write_text('/* Pinned real monthly returns; decimal units. Source details in manifest.json. */\nwindow.PortfolioData = '+json.dumps(data,separators=(',',':'))+';\n')
    with (OUT/'monthly-returns.csv').open('w',newline='') as f:
        writer=csv.writer(f,lineterminator='\n');writer.writerow(['month','Cnsmr','Manuf','HiTec','Hlth','Other','RF']);writer.writerows([[r['date'],*r['returns'],r['rf']] for r in rows])
    reference=calculate(rows);(OUT/'reference.json').write_text(json.dumps(reference,indent=2)+'\n')
    manifest={'sourceDescription':description,'coverage':['2015-01','2025-12'],'months':len(rows),'trainingMonths':96,'evaluationMonths':36,'unit':'Decimal simple monthly total returns; source percentages divided by 100','portfolioSection':'Average Value Weighted Returns -- Monthly','sources':[{'url':url,'filename':name,'sha256':hashlib.sha256((OUT/'source'/name).read_bytes()).hexdigest()} for name,url in SOURCES], 'selection':'Fixed historical training/holdout split; data after December 2025 deliberately excluded. Current revised-history download, not a point-in-time trading record.'}
    old=OUT/'manifest.json'
    manifest['retrievedUTC']=datetime.now(timezone.utc).isoformat() if args.refresh or not old.exists() else json.loads(old.read_text())['retrievedUTC']
    manifest['processedSHA256']=hashlib.sha256((OUT/'monthly-returns.csv').read_bytes()).hexdigest()
    old.write_text(json.dumps(manifest,indent=2)+'\n')
    print('132 contiguous aligned months; 96 training / 36 holdout; no missing sentinels. Training rf:',reference['rf'])
    print('Default 60% maximum-Sharpe weights:',reference['references'][1]['sharpes'][0]['weights'])
if __name__=='__main__':main()
