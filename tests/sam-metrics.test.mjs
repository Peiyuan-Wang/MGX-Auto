import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const measureSam=Function(readFileSync(new URL('../sam-metrics.js',import.meta.url),'utf8')+'\nreturn measureSam')()
const close=(x,y,tol=1e-8)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<=tol,'expected '+y+' ± '+tol+', got '+x)
function field(f,{W=201,H=201,s=.2,dz=.4}={}){
 const ht=new Float32Array(W*H)
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)ht[y*W+x]=f((x-100)*s,(y-100)*s)/dz
 return {ht,W,H,L:500,s,dz}
}
const disc=Array.from({length:360},(_,i)=>{
 const a=i*Math.PI/180
 return [100+70*Math.cos(a),100+70*Math.sin(a)]
})
const square=[[20,20],[180,20],[180,180],[20,180]]

test('planar SAM at the image edge, arbitrary winding, caller cell count and no input mutation',()=>{
 const im=field(()=>12),poly=[[0,0],[200,0],[200,200],[0,200]]
 const before=structuredClone({im,poly})
 const result=measureSam(im,poly,17)
 assert.deepEqual(result,{count:17,area:1600,projectedArea:1600,radius:Math.sqrt(1600/Math.PI),
  arc:0,curvature:0,profiles:18})
 assert.deepEqual(measureSam(im,[...poly].reverse(),17),result)
 assert.deepEqual({im,poly},before)
})

test('tilted plane and fractional concave outline use physical XY and Z units',()=>{
 const im=field((x,y)=>50+1.25*x-.6*y)
 const p=[[10.25,10.25],[160.75,10.25],[160.75,60.5],[120.25,60.5],[120.25,191],[10.25,191]]
 const result=measureSam(im,p,0)
 const expected=(150.5*180.75-40.5*130.5)*im.s**2
 close(result.projectedArea,expected)
 close(result.area,expected*Math.hypot(1,1.25,.6),1e-4)
 close(result.radius,Math.sqrt(expected/Math.PI))
 assert.equal(result.arc,0)
 assert.equal(result.curvature,0)
 assert.equal(result.count,0)
})

test('nonconvex section with two disjoint intervals integrates both, but no diameter bridges the gap',()=>{
 const im=field(x=>40+Math.max(x,0))
 const poly=[[10,10],[190,10],[190,190],[160,190],[160,40],[40,40],[40,190],[10,190]]
 const result=measureSam(im,poly,1)
 const half=(90*30+150*30)*im.s**2
 close(result.projectedArea,2*half)
 close(result.area,half*(1+Math.SQRT2),1e-5)
 assert.equal(result.profiles,0)
 assert.equal(result.arc,null)
})

test('fractional boundary clips the sloping triangle, ignoring invalid vertices only outside the polygon',()=>{
 const im={ht:new Float32Array([0,2,99,0]),L:100,s:1,dz:.5,W:2,H:2}
 const result=measureSam(im,[[0,0],[.75,0],[.75,.75]],0)
 close(result.projectedArea,.75**2/2)
 close(result.area,result.projectedArea*Math.sqrt(3))
 assert.equal(result.arc,null)
 assert.equal(measureSam(im,[[0,0],[.75,0],[.75,.8]],0).area,null)
})

test('spherical cap agrees with analytic surface area, central angle and curvature',()=>{
 const R=20,r=14
 const im=field((x,y)=>30-Math.sqrt(Math.max(0,R*R-x*x-y*y)))
 const m=measureSam(im,disc,25)
 close(m.projectedArea,Math.PI*r*r,.04)
 close(m.radius,r,.001)
 close(m.area,2*Math.PI*R*(R-Math.sqrt(R*R-r*r)),.04)
 close(m.arc,2*Math.asin(r/R),.0001)
 close(m.curvature,1/R,.00001)
 assert.equal(m.profiles,18)
 const scaled=measureSam({...im,s:im.s*2,dz:im.dz*2},disc,25)
 close(scaled.area,4*m.area)
 close(scaled.projectedArea,4*m.projectedArea)
 close(scaled.radius,2*m.radius)
 close(scaled.arc,m.arc)
 close(scaled.curvature,m.curvature/2)
})

test('missing data retain projected geometry and distinguish zero curvature from no measurement',()=>{
 const im=field(()=>25),original=measureSam(im,square,14)
 for(const missing of [im.L-1,im.L,NaN]){
  const ht=im.ht.slice()
  ht[100*im.W+150]=missing
  const partial=measureSam({...im,ht},square,14)
  assert.equal(partial.area,null)
  assert.equal(partial.profiles,17)
  assert.equal(partial.arc,0)
  ht.fill(missing)
  const absent=measureSam({...im,ht},square,14)
  assert.deepEqual(absent,{...original,area:null,profiles:0,arc:null,curvature:null})
  assert.deepEqual(measureSam({s:im.s},square,14),absent)
 }
 assert.deepEqual(measureSam(im,[],14),{count:14,area:null,projectedArea:null,radius:null,profiles:0,arc:null,curvature:null})
})

test('missing vertices beyond a grid-aligned edge are harmless, sparse surviving profiles are not averaged',()=>{
 const im=field(()=>12)
 const drop=x=>{
  for(let y=0;y<im.H;y++)im.ht.fill(im.L,y*im.W+x,(y+1)*im.W)
 }
 const result=measureSam(im,square,12)
 drop(181)
 assert.deepEqual(measureSam(im,square,12),result)
 drop(120)
 const sparse=measureSam(im,square,12)
 assert.ok(sparse.profiles>0&&sparse.profiles<9)
 assert.equal(sparse.arc,null)
 assert.equal(sparse.curvature,null)
 assert.equal(sparse.area,null)
})
