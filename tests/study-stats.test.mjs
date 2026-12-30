import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const src=readFileSync(new URL('../study-stats.js',import.meta.url),'utf8')
const {analyze,stars}=Function(src+'\nreturn studyStats')()
const close=(a,b)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<=2e-12*Math.abs(b),a+' ≠ '+b)

// Numeric references from SciPy ttest_ind(equal_var=False), kruskal,
// exhaustive permutation_test and statsmodels anova_oneway(use_var='unequal')
// and multipletests(method='holm'). No runtime dependency on those packages.
const uneven=[[1,2,3,20],[4,6,6,8],[7,8,10]]
const triples=[[1,2,3],[4,5,6],[7,8,9]]
test('summary counts zero, excludes missing values and retains outliers beyond the whiskers',()=>{
 const input=[[20,null,1,3,2],[0,null],[null,NaN,Infinity]]
 const before=structuredClone(input)
 const {summaries:[a,b,c],overall,pairs}=analyze(input)
 assert.deepEqual(a,{n:4,mean:6.5,sd:9.03696114115064,sem:4.51848057057532,
  min:1,q1:1.75,median:2.5,q3:7.25,max:20,low:1,high:3})
 assert.deepEqual(b,{n:1,mean:0,sd:null,sem:null,min:0,q1:0,median:0,q3:0,max:0,low:0,high:0})
 assert.equal(c.n,0)
 assert(Object.entries(c).every(([key,val])=>key==='n'||val===null))
 assert.equal(overall.p,null)
 assert(pairs.every(t=>t.p===null&&t.adjusted===null&&t.stars===''&&t.note))
 assert.deepEqual(input,before)
})
test('two groups use a two-sided heteroscedastic t test without a second adjustment',()=>{
 const {overall,pairs:[r]}=analyze([[3,4,5,6],[3,3,4,8,9]])
 assert.equal(overall,null)
 assert.equal(r.name,'Welch t')
 close(r.stat,-.624538352779954)
 close(r.p,.5561261200141449)
 assert.equal(r.p,r.adjusted)
 assert.equal(r.stars,'ns')
})
test('unequal sizes and unequal variances agree with Welch ANOVA and Holm',()=>{
 const {overall:r,pairs}=analyze(uneven)
 assert.equal(r.name,'Welch ANOVA')
 close(r.stat,1.6656377872495414)
 close(r.p,.28072697484269227)
 assert.deepEqual(pairs.map(({i,j})=>[i,j]),[[0,1],[0,2],[1,2]])
 const p=[.9197687265969607,.7153696611496603,.11445719577334676]
 pairs.forEach((t,i)=>close(t.p,p[i]))
 assert.equal(pairs[0].adjusted,1)
 assert.equal(pairs[1].adjusted,1)
 close(pairs[2].adjusted,p[2]*3)
})
test('Holm is monotone, preserves equal P values and labels the adjusted results',()=>{
 const {overall:r,pairs}=analyze(triples)
 close(r.stat,23.142857142857142)
 close(r.p,.006327479338842975)
 close(pairs[0].adjusted,.042623282257513454)
 close(pairs[1].adjusted,.00547878200477995)
 assert.equal(pairs[2].adjusted,pairs[0].adjusted)
 assert.deepEqual(pairs.map(r=>r.stars),['*','**','*'])
 const missing=analyze([triples[0],[],triples[2]])
 assert.equal(missing.overall.p,null)
 assert.equal(missing.pairs[0].adjusted,null)
 close(missing.pairs[1].adjusted,3*missing.pairs[1].p)
})
test('tied ranks use the exact conditional permutation distribution, also with unequal n',()=>{
 const {overall:r,pairs}=analyze(uneven,'rank')
 close(r.stat,2.8497706422018387)
 close(r.p,.25887445887445887)
 assert.match(r.note,/精确.*11550.*并列/)
 assert.deepEqual(pairs.map(t=>t.stat),[4,3,1.5])
 const p=[.3142857142857143,.4,.17142857142857143]
 const adj=[p[0]*2,p[0]*2,p[2]*3]
 pairs.forEach((t,i)=>{close(t.p,p[i]);close(t.adjusted,adj[i])})
 const swapped=analyze(uneven.toReversed(),'rank')
 close(swapped.overall.p,r.p)
 close(swapped.pairs[0].p,p[2])
 assert.equal(swapped.pairs[0].stat,10.5)
 const {pairs:[t]}=analyze([[3,4,5,6],[3,3,4,8,9]],'rank')
 close(t.p,.9523809523809523)
 assert.equal(t.p,t.adjusted)
})
test('Kruskal–Wallis switches from exact to tie-corrected asymptotic inference',()=>{
 const exact=analyze(triples,'rank').overall
 close(exact.stat,7.2)
 close(exact.p,.0035714285714285713)
 const r=analyze([[1,4,5,9,9,9,10,12,13,15],[6,6,6,8,9,10,15],[2,3,3,3,4,5,6,6]],'rank').overall
 close(r.stat,8.968082970893292)
 close(r.p,.011287701763522305)
 assert.match(r.note,/χ².*并列/)
})
test('undefined or underpowered contrasts stay unavailable, never false positives or ns',()=>{
 for(const method of ['rank','parametric']){
  const a=analyze([[.1,.1,.1],[.1,.1],[.1,.1]],method)
  assert.equal(a.overall.p,null)
  assert(a.pairs.every(r=>r.p===null&&r.stars===''&&r.note))
  assert.equal(analyze([[2,3],[null,2]],method).pairs[0].p,null)
  assert.deepEqual(analyze([[1,2,3]],method).pairs,[])
 }
 const a=analyze([[1,1],[2,2],[0,1,2]])
 assert.equal(a.overall.p,null)
 assert.equal(a.pairs[0].p,null)
 assert.equal(a.pairs[1].p,1)
 close(analyze([[2,2,2],[3,3,3,3]],'rank').pairs[0].p,.05714285714285714)
})
test('tail precision is retained for two groups of 30',()=>{
 const a=[Array.from({length:30},(_,i)=>i),Array.from({length:30},(_,i)=>30+i)]
 const r=analyze(a).pairs[0],u=analyze(a,'rank').pairs[0]
 close(r.p,4.056411742426919e-19)
 close(u.p,1.691123389214474e-17)
 assert.equal(r.stars,'****')
 assert.equal(u.stars,'****')
})
test('exact two-sided Mann–Whitney retains extreme tails at 50 samples per group',()=>{
 for(const [offset,p] of [[37,6.021505768992047e-8],[99,1.9823306042836686e-29]]){
  const groups=[0,offset].map(k=>Array.from({length:50},(_,j)=>2*j+k))
  close(analyze(groups,'rank').pairs[0].p,p)
 }
})
test('significance thresholds use unrounded probabilities',()=>{
 assert.deepEqual([NaN,null,1,.0500001,.05,.01,.001,.0001,0].map(stars),
  ['','','ns','ns','*','**','***','****','****'])
 assert.throws(()=>analyze(Array.from({length:11},()=>[1,2])))
 assert.throws(()=>analyze([Array(51).fill(1)]))
 assert.throws(()=>analyze([[]],'other'))
})
test('Welch F, tie-corrected H and Holm across four to ten groups match SciPy and statsmodels',()=>{
 const references=[
  [4,14.370103827386199,7.698087985696123e-05,15.878200272589092,.0012010831417606782,.10825105013385432,.00013895843999058447],
  [5,17.200478427089614,3.3903901609185196e-06,21.813995678056138,.00021824952098498755,.16237657520078147,1.5181574364365128e-05],
  [6,20.430523678528246,8.806964475229145e-08,28.841930637125202,2.490327197672304e-05,.21650210026770864,1.0069960487245964e-06],
  [7,24.938899120389166,9.015642725126591e-10,38.3659406929866,9.526795303355398e-07,.2702328499217822,3.971548224646655e-08],
  [8,28.502452887510273,9.435540544737585e-12,48.86974047114357,2.406253026957066e-08,.3242794199061387,6.308375377763768e-09],
  [9,33.52438815041918,3.498816294976215e-14,62.046335538188224,1.8464862244879252e-10,.3513027048983169,3.6876025665179896e-10],
  [10,127.98209167093056,6.62311722608865e-78,356.7459693579809,2.270710571526909e-71,.060764837959515705,1.258433970695163e-41]
 ]
 for(const [k,F,pF,H,pH,first,last] of references){
  const groups=Array.from({length:k},(_,i)=>Array.from({length:k===10?50:7+i},(_,j)=>i*2+(i+1)*j%13))
  const welch=analyze(groups),rank=analyze(groups,'rank')
  close(welch.overall.stat,F);close(welch.overall.p,pF)
  close(rank.overall.stat,H);close(rank.overall.p,pH)
  assert.ok(rank.overall.note.includes('df = '+(k-1)))
  assert.equal(rank.pairs.length,k*(k-1)/2)
  close(welch.pairs[0].adjusted,first)
  close(welch.pairs[k-2].adjusted,last)
 }
})
test('small four-group samples use exact allocation probabilities, large near-null samples use χ²',()=>{
 const r=analyze([[1,2],[3,4],[5,6],[7,8]],'rank').overall
 close(r.stat,6.666666666666664);close(r.p,.009523809523809525)
 assert.match(r.note,/精确.*2520/)
 const groups=[[1,2,4,6,5,5,2,2],[1,2,3,5,4,5,2,2],[1,2,4,5,5,5,2,2],[1,2,4,5,4,5,2,2]]
 close(analyze(groups,'rank').overall.p,.975455948479557)
})
test('ten groups fit all scatter points, labels and reference links inside the plot',()=>{
 const source=['study-model','study-chart'].map(f=>readFileSync(new URL('../'+f+'.js',import.meta.url),'utf8')).join('\n')
 const {studyModel,studyChart}=Function(src+'\n'+source+'\nreturn {studyModel,studyChart}')()
 const groups=Array.from({length:10},(_,i)=>({id:'g'+i,name:'长名称实验组 '+i}))
 const samples=groups.flatMap(g=>Array.from({length:50},(_,i)=>({id:g.id+'-'+i,name:'样本'+i,groupId:g.id,result:{meanSize:1+i}})))
 const m=studyModel.metrics[0],report=studyModel.report({groups,samples},m)
 const plot=linkGroup=>studyChart(report,m,{scatter:true,links:true,linkGroup},()=>'teal',String,String)
 const svg=plot('g4')
 assert.equal(report.pairs.length,45)
 assert.equal((svg.match(/data-detail=/g)||[]).length,500)
 assert.equal((svg.match(/stroke="#3f5d58"/g)||[]).length,9)
 assert.ok(svg.includes(groups[4].name)&&!svg.includes('NaN'))
 assert.match(plot(),/仅显示与「长名称实验组 0」/)
 const [,w,h]=svg.match(/viewBox="0 0 (\d+) (\d+)"/).map(Number)
 for(const [,x,y] of svg.matchAll(/ cx="([^"]+)" cy="([^"]+)"/g)){
  assert.ok(+x>65&&+x<w-20&&+y>250&&+y<h-61)
 }
})
