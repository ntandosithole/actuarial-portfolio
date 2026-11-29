import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url),M=require('../assets/portfolio/model.js');
const data=JSON.parse(readFileSync(new URL('../assets/portfolio/monthly-returns.json',import.meta.url)));
const ref=JSON.parse(readFileSync(new URL('../assets/portfolio/reference.json',import.meta.url)));
const train=data.rows.filter(r=>r.date<='2022-12'),hold=data.rows.filter(r=>r.date>='2023-01'),fit=M.estimate(train);
const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<t,`${a} differs from ${b}`);
test('pinned real data have 132 unique contiguous months and correct split',()=>{
 assert.equal(data.rows.length,132);assert.equal(train.length,96);assert.equal(hold.length,36);
 const dates=Array.from({length:132},(_,i)=>`${2015+Math.floor(i/12)}-${String(i%12+1).padStart(2,'0')}`);
 assert.deepEqual(data.rows.map(r=>r.date),dates);
 assert.ok(data.rows.every(r=>r.returns.length===5&&r.returns.every(v=>Number.isFinite(v)&&v>-1)&&Number.isFinite(r.rf)));
});
test('annual arithmetic means, sample covariance and cash rate agree with NumPy',()=>{
 fit.mu.forEach((v,i)=>near(v,ref.mu[i],1e-12));
 fit.cov.forEach((row,i)=>row.forEach((v,j)=>near(v,ref.cov[i][j],1e-12)));near(fit.rf,ref.rf,1e-12);
});
for(const check of ref.references){
 test(`active-set optimiser agrees with independent SciPy solutions at cap ${check.cap}`,()=>{
  const gmv=M.minimum(fit.mu,fit.cov,check.cap);gmv.weights.forEach((v,i)=>near(v,check.gmv[i],2e-5));
  for(const p of check.frontier){const result=M.minimum(fit.mu,fit.cov,check.cap,p.target);assert.ok(result);near(result.expected,p.target,1e-7);near(result.vol**2,p.variance,1e-8);}
  for(const s of check.sharpes){const solution=M.optimise(fit.mu,fit.cov,check.cap,s.rf);near(solution.optimal.sharpe,s.sharpe,2e-6);solution.optimal.weights.forEach((v,i)=>near(v,s.weights[i],3e-5));
   for(const p of solution.frontier){near(p.weights.reduce((a,b)=>a+b),1);assert.ok(p.weights.every(w=>w>=-1e-8&&w<=check.cap+1e-8));}
  }
 });
}
test('minimum variance has known two-asset solution and impossible caps fail',()=>{
 const p=M.minimum([.1,.15],[[.04,0],[0,.09]],1);near(p.weights[0],.09/.13);near(p.weights[1],.04/.13);
 assert.throws(()=>M.minimum(fit.mu,fit.cov,.1));
 assert.equal(M.minimum(fit.mu,fit.cov,.6,1),null);
 assert.throws(()=>M.optimise(fit.mu,fit.cov,.6,1));
});
test('holdout is not used to estimate weights; changing future returns changes only evaluation',()=>{
 const first=M.optimise(fit.mu,fit.cov,.6,fit.rf).optimal;
 const changed=hold.map(r=>({...r,returns:r.returns.map(v=>v+.01)}));
 assert.ok(M.evaluate(changed,first.weights).wealth>M.evaluate(hold,first.weights).wealth);
 const again=M.optimise(M.estimate(train).mu,fit.cov,.6,fit.rf).optimal;
 assert.deepEqual(again.weights,first.weights);
});
test('costs reduce wealth and initial cash deployment is charged once',()=>{
 const rows=[{date:'2023-01',returns:[.1,0],rf:0},{date:'2023-02',returns:[0,.1],rf:0}];
 const gross=M.evaluate(rows,[.5,.5],0);near(gross.wealth,1.05**2);
 const net=M.evaluate(rows,[.5,.5],10);near(net.wealth,.999*1.05**2*(1-.001*(.5*1.1/1.05-.5)));
 assert.ok(net.wealth<gross.wealth);assert.equal(net.path.length,3);
});

test('holdout metrics and turnover agree with an independent NumPy implementation',()=>{
 for(const portfolio of ref.evaluation)for(const expected of portfolio.results){
  const actual=M.evaluate(hold,portfolio.weights,expected.cost);
  for(const key of ['wealth','cagr','vol','sharpe','maxDrawdown','turnover'])near(actual[key],expected[key],1e-10);
 }
});
