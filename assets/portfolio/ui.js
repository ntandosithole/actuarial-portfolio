(function(){
 'use strict';
 const M=window.PortfolioModel,D=window.PortfolioData,$=id=>document.getElementById(id);
 const train=D.rows.filter(r=>r.date<=D.training[1]),hold=D.rows.filter(r=>r.date>=D.evaluation[0]),fit=M.estimate(train);
 const pct=x=>(100*x).toFixed(2)+'%',usd=x=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(x);
 const svgNS='http://www.w3.org/2000/svg';let state=null;
 function elem(tag,text){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;}
 function svgElem(tag,attr={},text){const e=document.createElementNS(svgNS,tag);Object.entries(attr).forEach(([k,v])=>e.setAttribute(k,v));if(text!==undefined)e.textContent=text;return e;}
 function frame(id,xmin,xmax,ymin,ymax,xlabel,ylabel,formatter){
  const host=$(id);host.replaceChildren();const W=Math.max(290,host.clientWidth),H=340,L=57,R=20,T=25,B=58;
  const x=v=>L+(v-xmin)/(xmax-xmin)*(W-L-R),y=v=>H-B-(v-ymin)/(ymax-ymin)*(H-T-B);
  const svg=svgElem('svg',{viewBox:`0 0 ${W} ${H}`,role:'img','aria-label':host.getAttribute('aria-label')});
  svg.append(svgElem('title',{},host.getAttribute('aria-label')));
  for(let i=0;i<=4;i++){
   const xv=xmin+(xmax-xmin)*i/4,yv=ymin+(ymax-ymin)*i/4;
   svg.append(svgElem('line',{x1:L,x2:W-R,y1:y(yv),y2:y(yv),stroke:'#e0e8ed'}));
   svg.append(svgElem('text',{x:L-8,y:y(yv)+4,'text-anchor':'end',fill:'#465d6d','font-size':12},formatter.y(yv)));
   svg.append(svgElem('text',{x:x(xv),y:H-B+23,'text-anchor':'middle',fill:'#465d6d','font-size':12},formatter.x(xv)));
  }
  svg.append(svgElem('line',{x1:L,x2:W-R,y1:H-B,y2:H-B,stroke:'#8394a0'}));
  svg.append(svgElem('text',{x:(L+W-R)/2,y:H-8,'text-anchor':'middle','font-size':12,fill:'#263f51'},xlabel));
  svg.append(svgElem('text',{x:L,y:14,'font-size':12,fill:'#263f51'},ylabel));host.append(svg);
  return{svg,x,y};
 }
 function charts(){
  if(!state)return;const {solution,selected,comparison}=state;
  const singles=fit.mu.map((expected,i)=>({expected,vol:Math.sqrt(fit.cov[i][i])}));
  const all=[...solution.frontier,...singles,solution.equal];
  const xmin=Math.min(...all.map(p=>p.vol))*.82,xmax=Math.max(...all.map(p=>p.vol))*1.09;
  const ymin=Math.min(...all.map(p=>p.expected))*.82,ymax=Math.max(...all.map(p=>p.expected))*1.08;
  const p=frame('mv-frontier',xmin,xmax,ymin,ymax,'Annualised volatility (%)','Estimated annual arithmetic return (%)',{x:v=>(v*100).toFixed(1),y:v=>(v*100).toFixed(1)});
  const path=solution.frontier.map((v,i)=>`${i?'L':'M'}${p.x(v.vol)},${p.y(v.expected)}`).join(' ');
  p.svg.append(svgElem('path',{d:path,fill:'none',stroke:'#167f78','stroke-width':3}));
  singles.forEach((v,i)=>{
   const e=svgElem('circle',{cx:p.x(v.vol),cy:p.y(v.expected),r:4.5,fill:'#fff',stroke:'#687e8e','stroke-width':1.5});
   e.append(svgElem('title',{},`${D.assets[i].name}: ${pct(v.expected)} return, ${pct(v.vol)} volatility. Single-sector reference, not cap-constrained.`));p.svg.append(e);
   p.svg.append(svgElem('text',{x:p.x(v.vol)+5,y:p.y(v.expected)-8,'font-size':11,fill:'#526776'},D.assets[i].id));
  });
  [[solution.gmv,'#425b79','Minimum variance'],[solution.equal,'#a8752a','Equal weight'],[selected,'#b14a53','Selected portfolio']].forEach(([v,color,label],i)=>{
   const x=p.x(v.vol),y=p.y(v.expected);
   const mark=i===0?svgElem('rect',{x:x-5,y:y-5,width:10,height:10,fill:color}):i===1?svgElem('path',{d:`M${x},${y-6}L${x+6},${y}L${x},${y+6}L${x-6},${y}Z`,fill:color}):svgElem('circle',{cx:x,cy:y,r:7,fill:color,stroke:'white','stroke-width':2});
   mark.append(svgElem('title',{},`${label}: ${pct(v.expected)} estimated return, ${pct(v.vol)} volatility.`));p.svg.append(mark);
  });
  const paths=comparison.map(c=>c.evaluation.path),max=Math.max(...paths.flat().map(r=>r.value))*1.05,min=Math.min(...paths.flat().map(r=>r.value))*.97;
  const wealth=frame('mv-wealth',0,hold.length,min,max,'Months since December 2022','Growth of $1, net of assumed costs',{x:v=>String(Math.round(v)),y:v=>'$'+v.toFixed(2)});
  comparison.forEach((c,i)=>wealth.svg.append(svgElem('path',{d:c.evaluation.path.map((v,j)=>`${j?'L':'M'}${wealth.x(j)},${wealth.y(v.value)}`).join(' '),fill:'none',stroke:['#b14a53','#425b79','#a8752a'][i],'stroke-width':i===0?3:2,'stroke-dasharray':i===1?'7 4':i===2?'2 4':''})));
 }
 function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=elem('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 function run(){
  const cap=Number($('mv-cap').value),rf=$('mv-rf').value==='historical'?fit.rf:Number($('mv-rf').value),cost=Number($('mv-cost').value);
  try{
   const solution=M.optimise(fit.mu,fit.cov,cap,rf),selected=$('mv-objective').value==='gmv'?solution.gmv:solution.optimal;
   const label=$('mv-objective').value==='gmv'?'Minimum variance':'Maximum Sharpe';
   const comparison=[{label:'Selected: '+label,portfolio:selected},{label:'Minimum variance',portfolio:solution.gmv},{label:'Equal weight',portfolio:solution.equal}].map(c=>({...c,evaluation:M.evaluate(hold,c.portfolio.weights,cost)}));
   state={solution,selected,comparison,cap,rf,cost,label};
   $('mv-status').textContent=`${label} selected · long-only · fully invested · ${Math.round(cap*100)}% sector cap · ${pct(rf)} annual cash-rate assumption · estimated on 96 months only.`;
   const metrics=$('mv-metrics');metrics.replaceChildren();
   [[pct(selected.expected),'Estimated return / year'],[pct(selected.vol),'Estimated volatility / year'],[selected.sharpe.toFixed(2),'Estimated Sharpe ratio'],[pct(comparison[0].evaluation.cagr),'Holdout CAGR, after assumed costs']].forEach(([v,l])=>{const box=elem('div');box.append(elem('strong',v),elem('span',l));metrics.append(box);});
   const rows=$('mv-weights');rows.replaceChildren();
   D.assets.forEach((asset,i)=>{const tr=elem('tr');[asset.name,pct(selected.weights[i]),usd(selected.weights[i]*10000),pct(fit.mu[i]),pct(Math.sqrt(fit.cov[i][i]))].forEach(v=>tr.append(elem('td',v)));rows.append(tr);});
   const tbody=$('mv-comparison');tbody.replaceChildren();
   comparison.forEach(c=>{const tr=elem('tr');[c.label,pct(c.evaluation.cagr),pct(c.evaluation.vol),c.evaluation.sharpe.toFixed(2),pct(c.evaluation.maxDrawdown),('$'+c.evaluation.wealth.toFixed(2))].forEach(v=>tr.append(elem('td',v)));tbody.append(tr);});
   const delta=(comparison[0].evaluation.cagr-comparison[2].evaluation.cagr)*100;
   $('mv-interpretation').textContent=`The selected allocation ${delta>=0?'exceeded':'trailed'} equal weighting by ${Math.abs(delta).toFixed(2)} percentage points of annualised holdout growth. Its holdout maximum drawdown was ${pct(comparison[0].evaluation.maxDrawdown)}. This is a historical comparison, not evidence that the allocation will remain optimal.`;
   $('mv-selected-name').textContent=label+' allocation';
   $('mv-cash-note').textContent=`The default cash rate is the training-period average one-month T-bill return, annualised arithmetically (${pct(fit.rf)}). Changing it tests the selection assumption; realised holdout Sharpe ratios always use the actual monthly holdout T-bill returns.`;
   charts();
  }catch(error){$('mv-status').textContent=error.message;}
 }
 ['mv-cap','mv-rf','mv-cost','mv-objective'].forEach(id=>$(id).addEventListener('change',run));
 $('mv-download').addEventListener('click',()=>{if(!state)return;const lines=['asset,weight,illustrative_usd_10000',...D.assets.map((a,i)=>`${a.id},${state.selected.weights[i]},${state.selected.weights[i]*10000}`)];download('selected-portfolio.csv',lines.join('\n'),'text/csv');});
 $('mv-evidence').addEventListener('click',()=>{if(!state)return;download('portfolio-results.json',JSON.stringify({training:D.training,evaluation:D.evaluation,cap:state.cap,rf:state.rf,costBps:state.cost,objective:state.label,selected:state.selected,frontier:state.solution.frontier,comparison:state.comparison},null,2),'application/json');});
 run();let resize;window.addEventListener('resize',()=>{clearTimeout(resize);resize=setTimeout(charts,100);});
}());
