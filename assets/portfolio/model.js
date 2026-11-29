/* Mean-variance optimisation, using decimal simple monthly returns. */
(function (root) {
  'use strict';
  const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i],0);
  const mean = x => x.reduce((s,v)=>s+v,0)/x.length;
  const variance = (w,cov) => dot(w,cov.map(row=>dot(row,w)));
  function estimate(rows) {
    if (rows.length<2) throw new Error('At least two monthly observations are required.');
    const n=rows[0].returns.length, monthly=Array.from({length:n},(_,j)=>mean(rows.map(r=>r.returns[j])));
    const cov=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>12*rows.reduce((s,r)=>s+(r.returns[i]-monthly[i])*(r.returns[j]-monthly[j]),0)/(rows.length-1)));
    return {mu:monthly.map(x=>12*x),cov,rf:12*mean(rows.map(r=>r.rf)),months:rows.length};
  }
  function solve(A,b) {
    A=A.map(row=>row.slice());b=b.slice();const n=b.length;
    for(let col=0;col<n;col++) {
      let p=col;for(let r=col+1;r<n;r++) if(Math.abs(A[r][col])>Math.abs(A[p][col])) p=r;
      if(Math.abs(A[p][col])<1e-12) return null;
      [A[p],A[col]]=[A[col],A[p]];[b[p],b[col]]=[b[col],b[p]];
      for(let r=col+1;r<n;r++) {const f=A[r][col]/A[col][col];for(let c=col;c<n;c++) A[r][c]-=f*A[col][c];b[r]-=f*b[col];}
    }
    const x=Array(n).fill(0);for(let i=n-1;i>=0;i--){let s=b[i];for(let j=i+1;j<n;j++)s-=A[i][j]*x[j];x[i]=s/A[i][i];}return x;
  }
  function point(w,mu,cov,rf=0) {
    const expected=dot(w,mu),vol=Math.sqrt(Math.max(0,variance(w,cov)));
    return {weights:w,expected,vol,sharpe:vol>0?(expected-rf)/vol:null};
  }
  // Enumerate every lower/free/upper active face. Solve the equality-constrained
  // quadratic on each face, retaining the feasible solution of least variance.
  // For five assets there are only 3^5 = 243 possible active sets.
  function minimum(mu,cov,cap,target=null) {
    const n=mu.length;
    if(!Number.isFinite(cap)||cap<1/n-1e-12||cap>1) throw new Error('Infeasible weight cap.');
    let best=null,bestVar=Infinity;
    for(let mask=0;mask<3**n;mask++) {
      let code=mask;const free=[],w=Array(n).fill(0);
      for(let i=0;i<n;i++){const state=code%3;code=Math.floor(code/3);if(state===1)free.push(i);if(state===2)w[i]=cap;}
      const budget=1-w.reduce((a,b)=>a+b,0);
      if(budget< -1e-9||budget>free.length*cap+1e-9)continue;
      const needed=target===null?null:target-dot(w,mu);
      if(free.length===0) {if(Math.abs(budget)>1e-8||(target!==null&&Math.abs(needed)>1e-8))continue;}
      else if(free.length===1) {w[free[0]]=budget;if(target!==null&&Math.abs(dot(w,mu)-target)>1e-8)continue;}
      else {
        const m=free.length,k=target===null?1:2,size=m+k;
        const A=Array.from({length:size},()=>Array(size).fill(0)),b=Array(size).fill(0);
        for(let i=0;i<m;i++){
          for(let j=0;j<m;j++)A[i][j]=cov[free[i]][free[j]];
          b[i]=-dot(cov[free[i]],w);
          A[i][m]=1;A[m][i]=1;
          if(k===2){A[i][m+1]=mu[free[i]];A[m+1][i]=mu[free[i]];}
        }
        b[m]=budget;if(k===2)b[m+1]=needed;
        const x=solve(A,b);if(!x)continue;free.forEach((j,i)=>{w[j]=x[i];});
      }
      if(w.some(x=>x< -1e-8||x>cap+1e-8)||Math.abs(w.reduce((a,b)=>a+b,0)-1)>1e-7)continue;
      const v=variance(w,cov);if(v<bestVar){bestVar=v;best=w.map(x=>Math.abs(x)<1e-12?0:x);}
    }
    return best?point(best,mu,cov):null;
  }
  function optimise(mu,cov,cap,rf) {
    const gmv=minimum(mu,cov,cap);
    if(!gmv)throw new Error('No feasible portfolio.');
    const order=mu.map((x,i)=>i).sort((a,b)=>mu[b]-mu[a]),maxWeights=Array(mu.length).fill(0);let remaining=1;
    order.forEach(i=>{maxWeights[i]=Math.min(cap,remaining);remaining-=maxWeights[i];});
    const max=point(maxWeights,mu,cov,rf),lo=gmv.expected,hi=max.expected;
    if(hi<=rf)throw new Error('No portfolio has positive estimated excess return at this cash-rate assumption.');
    const at=t=>{const p=minimum(mu,cov,cap,t);return p?point(p.weights,mu,cov,rf):null;};
    // Sharpe ratio is quasiconcave along the upper minimum-variance frontier
    // while excess return is positive; refine the target beyond the plotted grid.
    let a=lo,b=hi;const ratio=(Math.sqrt(5)-1)/2;
    let c=b-ratio*(b-a),d=a+ratio*(b-a),pc=at(c),pd=at(d);
    for(let i=0;i<48;i++){
      if(pc.sharpe>pd.sharpe){b=d;d=c;pd=pc;c=b-ratio*(b-a);pc=at(c);}
      else{a=c;c=d;pc=pd;d=a+ratio*(b-a);pd=at(d);}
    }
    const min=point(gmv.weights,mu,cov,rf);
    const optimal=[min,max,pc,pd].sort((x,y)=>y.sharpe-x.sharpe)[0];
    const frontier=Array.from({length:61},(_,i)=>at(lo+(hi-lo)*i/60)).filter(Boolean);
    return {gmv:min,optimal,frontier,equal:point(Array(mu.length).fill(1/mu.length),mu,cov,rf)};
  }
  function evaluate(rows,weights,costBps=10) {
    const rate=costBps/10000;let wealth=1,peak=1,maxDrawdown=0,turnover=1;
    const net=[],excess=[],path=[{date:'2022-12',value:1}];
    rows.forEach((row,i)=>{
      const gross=dot(weights,row.returns);
      const drift=weights.map((w,j)=>w*(1+row.returns[j])/(1+gross));
      const trade=i===rows.length-1?0:drift.reduce((s,w,j)=>s+Math.abs(w-weights[j]),0)/2;
      turnover+=trade;
      const r=(i===0?1-rate:1)*(1+gross)*(1-rate*trade)-1;
      wealth*=1+r;peak=Math.max(peak,wealth);maxDrawdown=Math.min(maxDrawdown,wealth/peak-1);
      net.push(r);excess.push(r-row.rf);path.push({date:row.date,value:wealth});
    });
    const sd=x=>Math.sqrt(x.reduce((s,v)=>s+(v-mean(x))**2,0)/(x.length-1));
    return {cagr:wealth**(12/rows.length)-1,vol:sd(net)*Math.sqrt(12),sharpe:mean(excess)/sd(excess)*Math.sqrt(12),maxDrawdown,wealth,path,turnover,costBps};
  }
  const api={dot,mean,variance,estimate,minimum,optimise,point,evaluate};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PortfolioModel=api;
}(typeof globalThis!=='undefined'?globalThis:this));
