// Verify the worker dispatcher itself, mocking only projection and segmentation.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
const code=readFileSync(new URL('../worker.js',import.meta.url),'utf8')
const start=Function('self','must',code+`
 let previewStacks,surfaceDraft,previewCache
 function viewAlignment(){return null}
 projection=async(i,opts,hashes)=>{hashes?.push('input'+i);ims[i]={W:2,H:2};return {}}
 analyse=()=>({fresh:true})
 return request
`)
const opt={order:'auto',xy:0,z:0,radius:0}
const polys=[[[0,0],[1,2],[2,1]],[[0,0],[1,3],[3,1]]]
const segment={cmd:'segment',frames:polys.map(poly=>({poly}))}
async function gzip(data){
 return new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).blob()
}
const details=await gzip(JSON.stringify({cells:[{},{}],links:[]}))
const label=await gzip(Int32Array.of(0,1,2,3))
const candidate={key:'input0:input1',opt:{xy:0,z:0,radius:0,order:'auto'},polys,details,labels:[label,label]}
const prepare={cmd:'prepare',files:[1,2],opt,candidate}
function launch(){
 return start({postMessage(){}},assert)
}
test('batch review reuses verified segmentation once even if the setting fields have a different order',async()=>{
 const request=launch()
 await request(prepare)
 const restored=await request(segment)
 assert.deepEqual(restored.cells[1].labels,Int32Array.of(0,1,2,3))
 assert.deepEqual(await request(segment),{fresh:true})
})
test('changed files, calibration, SAM, editing, reprojection and invalid cache cannot reuse precomputed output',async()=>{
 for(const changes of [{key:'input1:input0'},{opt:{...opt,xy:.25}},{polys:polys.toReversed()},{details:new Blob(['bad'])},{labels:[await gzip(Int32Array.of(1)),label]}]){
  const request=launch()
  await request({...prepare,candidate:{...candidate,...changes}})
  assert.deepEqual(await request(segment),{fresh:true})
 }
 const request=launch()
 await request(prepare)
 await request({cmd:'reproject',i:1})
 assert.deepEqual(await request(segment),{fresh:true})
 await request(prepare)
 assert.deepEqual(await request({...segment,frames:segment.frames.map(f=>({...f,labels:[1]}))}),{fresh:true})
})
