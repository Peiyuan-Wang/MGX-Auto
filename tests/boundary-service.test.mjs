// Exercise the streamed model contract entirely in memory.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {infer,validateReview,ServiceError} from '../service/inference.mjs'
import {emptyRubricBook} from '../service/rubric-book.mjs'
import {stageRubric,reviewPrompt,isCellEdit} from '../service/prompts.mjs'

const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBL8AAAAASUVORK5CYII='
const sam={candidate_id:'shape_sam',image_id:'anchors_sam',count:20,step_um:1.5}
const early={candidate_id:'shape_cell_0_169',image_id:'anchors_0_169',count:12,step_um:0.4151}
const late={candidate_id:'shape_cell_1_179',image_id:'anchors_1_179',count:12,step_um:0.4151}
const malformed=status=>err=>err instanceof ServiceError&&err.status===status
function request(stage,targets,rubric){
  return {
    case_id:'test_case',revision:1,provider:'api',model:'test-model',stage,consent:true,context:'模拟边界',
    rubric,boundaries:targets,
    images:['raw',...targets.map(b=>b.image_id)].map(id=>({id,caption:'模拟图',data:pixel})),
    candidates:[...targets.map(b=>b.candidate_id),stage==='sam'?'smaller':'link_179_169','keep','defer']
      .map(id=>({id,label:id,op:{points:'private-geometry'}}))
  }
}
function answer(q,target,moves){
  const out={candidate_id:target.candidate_id,evidence_ids:['raw',target.image_id],reason:'模拟建议',next_check:'人工核对。',moves}
  if(q.rubric.rules.length)out.rubric_checks=q.rubric.rules.map(r=>({id:r.id,status:'pass',note:'模拟核查'}))
  return out
}
const movement=(point,steps=1)=>({point,steps})
async function run(q,reply,inspect=()=>{}){
  return infer(q,{token:'test-only',fetchImpl:async(url,req)=>{
    assert.equal(url,'https://api.openai.com/v1/responses')
    const msg=JSON.parse(req.body),input=JSON.parse(msg.input[0].content[0].text)
    assert.equal(msg.instructions,reviewPrompt(q.stage,q.rubric,q.boundaries))
    assert.doesNotMatch(req.body,/private-geometry/)
    assert.equal(msg.text.format.strict,true)
    inspect(msg,input,msg.text.format.schema)
    const event={type:'response.completed',response:{status:'completed',
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(reply)}]}]}}
    return new Response('data: '+JSON.stringify(event)+'\n\n',{headers:{'Content-Type':'text/event-stream'}})
  }})
}

for(const provider of ['api','chatgpt']){
  test(provider+' binds the prompted target to its indexed image and allows cyclic local changes',async()=>{
    for(const [stage,targets] of [['sam',[sam]],['segmentation',[early]],['lineage',[early,late]]]){
      const q=validateReview({...request(stage,targets),provider})
      for(const target of targets){
        const n=target.count,last=stage==='sam'?4:2
        const reply=answer(q,target,[movement(1,-3),movement(last,2),movement(n-1),movement(n,3)])
        assert.deepEqual(await run(q,reply,(msg,input,schema)=>{
          assert.deepEqual(input.boundaries,targets)
          assert.deepEqual(input.candidates,q.candidates)
          assert.match(msg.instructions,/黄短线朝外/)
          assert.match(msg.instructions,/人工确认/)
          assert.match(msg.instructions,/step_um/)
          assert(schema.required.includes('moves'))
          const moves=schema.properties.moves
          assert.equal(moves.type,'array')
          assert.equal(moves.items.additionalProperties,false)
          assert.deepEqual(moves.items.required,['point','steps'])
          assert.deepEqual(moves.items.properties.point.enum,Array.from({length:n},(_,i)=>i+1))
          assert.deepEqual(moves.items.properties.steps.enum,[-3,-2,-1,1,2,3])
        }),reply)
      }
    }
  })
}

test('nonshape choices require empty moves only when the request actually supplies anchors',async()=>{
  const q=validateReview(request('sam',[sam]))
  for(const id of ['keep','defer','smaller']){
    const reply={candidate_id:id,evidence_ids:['raw'],reason:'旧候选',next_check:'核对',moves:[]}
    assert.deepEqual(await run(q,reply),reply)
    for(const moves of [undefined,null,{},[movement(1)]])
      await assert.rejects(run(q,{...reply,moves}),malformed(502))
    const legacy=validateReview(request('sam',[]))
    const old={...reply};delete old.moves
    assert.deepEqual(await run(legacy,old,(msg,input,schema)=>{
      assert(!Object.hasOwn(input,'boundaries'))
      assert(!schema.required.includes('moves')&&!schema.properties.moves)
      assert(!msg.instructions.includes('moves'))
    }),old)
    await assert.rejects(run(legacy,reply),malformed(502))
  }
})

test('out-of-range, nonlocal, unreferenced or malformed moves are never admitted',async()=>{
  for(const [stage,target] of [['sam',sam],['lineage',late]]){
    const q=validateReview(request(stage,target===late?[early,late]:[sam]))
    const n=target.count,span=stage==='sam'?6:4
    const good=answer(q,target,[movement(1)])
    for(const moves of [undefined,null,{},[],[null],[{}],[false],[movement(0)],[movement(1.5)],[movement('1')],
      [movement(n+1)],[movement(1,0)],[movement(1,4)],[movement(1,-4)],[movement(1,-1.25)],[movement(1,'1')],
      [movement(1),movement(1,-1)],[movement(1),movement(span+1)],[movement(1),movement(n-span+1)],
      [movement(1),movement(2),movement(3),movement(4),movement(5)],[{...movement(1),x:0}]]){
      await assert.rejects(run(q,{...good,moves}),malformed(502))
    }
    const wrapped=answer(q,target,[movement(1),movement(n-span+2)])
    assert.deepEqual(await run(q,wrapped),wrapped)
    await assert.rejects(run(q,{...good,evidence_ids:['raw']}),malformed(502))
    await assert.rejects(run(q,{...good,arbitrary_path:[[1,2]]}),malformed(502))
    if(target===late)await assert.rejects(run(q,{...good,evidence_ids:[early.image_id]}),malformed(502))
  }
})

test('invalid, duplicate, missing, wrong-stage or unrelated anchor descriptions fail before dispatch',()=>{
  const source=request('sam',[sam])
  const reject=body=>assert.throws(()=>validateReview(body),malformed(400))
  for(const boundaries of [undefined,[],null,{},[null],[sam,sam],[early],['bad'],[{...sam,points:[[0,0]]}],
    [{...sam,count:12}],[{...sam,image_id:'raw'}],[{...sam,candidate_id:'keep'}],
    ...[0,-0.01,3.01,NaN,Infinity,'1',null].map(step_um=>[{...sam,step_um}])])
    reject({...source,boundaries})
  reject({...source,images:source.images.slice(0,1)})
  reject({...source,candidates:source.candidates.slice(1)})
  reject(request('noise',[sam]))
  reject(request('sam',[early]))
  reject(request('lineage',[sam]))
  reject(request('segmentation',[early,late,{...late,image_id:'anchors_1_11',candidate_id:'shape_cell_1_11'}]))
  const pair=request('lineage',[early,late])
  reject({...pair,boundaries:[early,early]})
  reject({...pair,boundaries:[{...early,image_id:late.image_id},{...late,image_id:early.image_id}]})
  for(const suffix of ['0_0','1_0001','2_3','1_-2','1_9007199254740992','1_1.5'])
    reject(request('lineage',[{...early,image_id:'anchors_'+suffix,candidate_id:'shape_cell_'+suffix}]))
})

test('stage and global lockouts remove shape choices from both input and output contracts',async()=>{
  assert(isCellEdit(early.candidate_id))
  assert(!isCellEdit(sam.candidate_id))
  for(const [stage,target,lock] of [['sam',sam,'global'],['sam',sam,'sam'],['segmentation',early,'segmentation'],
    ['lineage',late,'segmentation'],['lineage',late,'lineage']]){
    const book=emptyRubricBook()
    book.scopes[lock].allowEdits=false
    const q=validateReview(request(stage,[target],stageRubric(book,stage,'',true)))
    const reply={candidate_id:'keep',evidence_ids:['raw'],reason:'保持',next_check:'核对'}
    assert.deepEqual(await run(q,reply,(msg,input,schema)=>{
      assert(!input.boundaries)
      assert(!input.candidates.some(c=>c.id.startsWith('shape_')))
      assert(!schema.properties.candidate_id.enum.includes(target.candidate_id))
      assert(!schema.properties.moves)
      assert(!msg.instructions.includes('moves'))
    }),reply)
    await assert.rejects(run(q,{...reply,candidate_id:target.candidate_id}),malformed(502))
  }
})

test('a failed cell criterion downgrades a shape proposal to defer and clears movement, preserving unrelated links',async()=>{
  const book=emptyRubricBook()
  book.scopes.segmentation.rules.push({enabled:true,text:'无连续亮壁时不允许移动。'})
  const q=validateReview(request('lineage',[early],stageRubric(book,'lineage','',true)))
  for(const status of ['fail','uncertain']){
    const reply=answer(q,early,[movement(12,-1),movement(1,2)])
    reply.rubric_checks[0].status=status
    const out=await run(q,reply,(msg,input,schema)=>{
      assert.match(msg.instructions,/shape_cell_/)
      assert(schema.required.includes('moves')&&schema.required.includes('rubric_checks'))
    })
    assert.equal(out.candidate_id,'defer')
    assert.deepEqual(out.moves,[])
    assert.deepEqual(out.rubric_checks,reply.rubric_checks)
    const link={...reply,candidate_id:'link_179_169',moves:[]}
    assert.deepEqual(await run(q,link),link)
  }
})
