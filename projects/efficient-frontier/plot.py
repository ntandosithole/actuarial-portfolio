"""Generate the portfolio listing/social image from the independent reference.
Requires NumPy and Matplotlib; run from any directory after build_data.py.
"""
from pathlib import Path
import json
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
ROOT=Path(__file__).resolve().parents[2]
ref=json.loads((ROOT/'assets/portfolio/reference.json').read_text())
r=ref['references'][1];mu=np.array(ref['mu']);cov=np.array(ref['cov'])
fig,ax=plt.subplots(figsize=(12,6.75),dpi=140)
fig.patch.set_facecolor('#f6f9fb');ax.set_facecolor('#f6f9fb')
ax.plot([np.sqrt(p['variance'])*100 for p in r['frontier']],[p['target']*100 for p in r['frontier']],color='#167f78',lw=3,label='Efficient frontier')
for w,label,color,marker in [(r['sharpes'][0]['weights'],'Maximum Sharpe','#b14a53','o'),(r['gmv'],'Minimum variance','#425b79','s'),([.2]*5,'Equal weight','#a8752a','D')]:
 w=np.array(w);ax.scatter(np.sqrt(w@cov@w)*100,w@mu*100,c=color,s=90,marker=marker,label=label,zorder=5)
ax.set_title('Mean–variance portfolio lab',loc='left',fontsize=24,color='#0d2742',fontweight='bold',pad=38)
ax.text(0,1.04,'Real US industry returns · 2015–2022 estimation · long-only · 60% sector cap',transform=ax.transAxes,color='#526775',fontsize=12)
ax.set_xlabel('Estimated annual volatility (%)',fontsize=12);ax.set_ylabel('Estimated annual arithmetic return (%)',fontsize=12)
ax.grid(alpha=.2);ax.spines[['top','right']].set_visible(False);ax.legend(frameon=False,loc='lower right')
fig.text(.08,.025,'Source: Kenneth French Data Library · Historical estimates, not return forecasts',fontsize=10,color='#526775')
fig.subplots_adjust(left=.09,right=.97,bottom=.14,top=.80)
fig.savefig(ROOT/'assets/portfolio/frontier.png',metadata={'Author':'Ntando Sithole','Description':'Mean-variance frontier from real industry returns'})
