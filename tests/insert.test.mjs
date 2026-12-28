import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
const source=['poly.js','correct.js','seg.js','fill.js'].map(k=>readFileSync(new URL('../'+k,import.meta.url),'utf8')).join('\n')
const {insertCell,scanPoly,checkVoids,packLabels}=Function(source+'\nreturn {insertCell,scanPoly,checkVoids,packLabels}')()
const im={W:96,H:96,s:.2,quality:new Float32Array(96*96).fill(1)},poly=[[15,15],[80,15],[80,80],[15,80]],mask=scanPoly(im,poly)
function ring(){
 const labels=new Int32Array(96*96)
 for(let y=20;y<=68;y+=2)for(let x=20;x<=68;x+=2){
  labels[x+96*y]=y<36?1:y>52?2:x<36?3:x>52?4:0
 }
 return labels
}
test('closed gap is found and can be filled without changing any prior labels',()=>{
 const labels=ring(),seg=packLabels(im,labels),gaps=checkVoids(im,seg,poly)
 assert.equal(gaps.length,1)
 const old=labels.slice(),after=insertCell(im,labels,[gaps[0].point],mask)
 assert.deepEqual(old,labels)
 assert.equal(after.filter(v=>v===5).length,81)
 assert.equal(packLabels(im,after).cells.length,5)
 assert.equal(checkVoids(im,packLabels(im,after),poly).length,0)
 assert(old.every((v,j)=>!v||after[j]===v))
})
test('unbounded blank permits tracing but not flood fill, and previous cells are not occluded',()=>{
 const labels=ring()
 assert.throws(()=>insertCell(im,labels,[[76,44]],mask),/未闭合/)
 assert.throws(()=>insertCell(im,labels,[[24,24]],mask),/未标记/)
 const next=insertCell(im,labels,[[63,24],[79,24],[79,50],[63,50]],mask)
 assert(labels.every((v,j)=>!v||next[j]===v))
 assert.equal(packLabels(im,next).cells.length,5)
 assert.throws(()=>insertCell(im,labels,[[81,10],[91,10],[91,32],[81,32]],mask),/中心/)
})
