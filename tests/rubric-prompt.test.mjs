// In-process mock of the actual streamed request, without credentials or network.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {infer,validateReview,ServiceError} from '../service/inference.mjs'
import {emptyRubricBook} from '../service/rubric-book.mjs'
import {stageRubric,reviewPrompt,STAGES} from '../service/prompts.mjs'

const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBL8AAAAASUVORK5CYII='
const choices={
  sam:['smaller'],noise:['toggle_local','toggle_auto'],segmentation:['auto_0_1','merge_1_0','add_0_0'],
  lineage:['link_3_8','unlink_3','auto_0_1','merge_1_0','add_0_0']
}
function review(stage,rubric,provider='api',edits=choices[stage]){
  return validateReview({case_id:'sample',revision:2,provider,stage,rubric,consent:true,model:'local-fake',context:'模拟输入',
    images:[{id:'raw',caption:'模拟图',data:pixel}],
    candidates:[...edits,'keep','defer'].map(id=>({id,label:id,op:{text:'local-only-operation'}}))})
}
function fixture(){
  const book=emptyRubricBook()
  for(const [scope,group] of Object.entries(book.scopes)){
    group.rules=[
      {enabled:false,text:'do-not-send-'+scope},
      {enabled:true,text:'  标准-'+scope+'  '}
    ]
  }
  return book
}
function answer(query,id='keep'){
  const value={candidate_id:id,reason:'模拟理由',next_check:'人工验证',evidence_ids:['raw']}
  if(query.rubric.rules.length)value.rubric_checks=query.rubric.rules.map(r=>({id:r.id,status:'pass',note:'模拟证据'}))
  return value
}
async function run(query,reply,inspect=()=>{}){
  let calls=0
  const value=await infer(query,{token:'test-only',fetchImpl:async(url,request)=>{
    calls++
    assert.equal(url,'https://api.openai.com/v1/responses')
    const body=JSON.parse(request.body)
    assert.equal(body.store,false)
    assert.equal(body.stream,true)
    assert.equal(body.instructions,reviewPrompt(query.stage,query.rubric))
    assert(body.instructions.includes(STAGES[query.stage]))
    assert.equal(body.text.format.strict,true)
    const input=JSON.parse(body.input[0].content[0].text)
    assert.deepEqual(input.rubric,query.rubric)
    assert.deepEqual(input.candidates,query.candidates)
    assert.deepEqual(body.text.format.schema.properties.candidate_id.enum,query.candidates.map(c=>c.id))
    assert.doesNotMatch(request.body,/do-not-send-|local-only-operation/)
    inspect(body,input,body.text.format.schema)
    const event={type:'response.completed',response:{status:'completed',
      output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(reply)}]}]}}
    return new Response('data: '+JSON.stringify(event)+'\n\n',{headers:{'Content-Type':'text/event-stream'}})
  }})
  assert.equal(calls,1)
  return value
}
const failsWith=status=>err=>err instanceof ServiceError&&err.status===status

for(const provider of ['api','chatgpt']){
  test(provider+' sends only the enabled, relevant global, stage and case rules, using the preview prompt',async()=>{
    for(const [stage,code] of Object.entries({sam:'S',noise:'N',segmentation:'C',lineage:'L'})){
      const book=fixture()
      const selected=stageRubric(book,stage,'  单次补充  ')
      const query=review(stage,selected,provider,stage==='lineage'?['link_3_8']:choices[stage])
      const expected=[
        {id:'G1',scope:'global',text:'标准-global'},
        {id:code+'1',scope:stage,text:'标准-'+stage},
        {id:'T1',scope:'case',text:'单次补充'}
      ]
      assert.deepEqual(query.rubric.rules,expected)
      assert.equal(JSON.stringify(book).includes('单次补充'),false)
      const reply=answer(query)
      reply.rubric_checks.reverse()
      const output=await run(query,reply,(body,input,schema)=>{
        assert.equal(body.instructions.includes('单次补充'),false)
        assert.deepEqual(input.rubric.rules,expected)
        for(const scope of Object.keys(STAGES))if(scope!==stage)assert(!JSON.stringify(body).includes('标准-'+scope))
        assert(schema.required.includes('rubric_checks'))
        const checks=schema.properties.rubric_checks.items
        assert.equal(checks.additionalProperties,false)
        assert.deepEqual(checks.properties.id.enum,expected.map(r=>r.id))
        assert.deepEqual(checks.properties.status.enum,['pass','fail','uncertain'])
      })
      assert.deepEqual(output,answer(query))
    }
  })
}

test('disabling changes globally or within one stage trims both the payload and schema, and rejects an illegal reply',async()=>{
  for(const stage of Object.keys(STAGES))for(const source of ['global',stage]){
    const book=fixture()
    book.scopes[source].allowEdits=false
    const q=review(stage,stageRubric(book,stage,'',true))
    assert.deepEqual(q.candidates.map(c=>c.id),['keep','defer'])
    assert.equal(q.rubric.allowEdits,false)
    assert.equal(q.rubric.allowCellEdits,false)
    assert.deepEqual(await run(q,answer(q)),answer(q))
    await assert.rejects(run(q,answer(q,choices[stage][0])),failsWith(502))
  }
})

test('lineage honors segmentation permissions and applies the extra rules only when offering cell edits',async()=>{
  const book=fixture()
  const q=review('lineage',stageRubric(book,'lineage','',true))
  assert.deepEqual(q.rubric.rules.map(r=>r.id),['G1','L1','C1'])
  for(const id of choices.lineage){
    const reply=answer(q,id)
    reply.rubric_checks.find(c=>c.id==='C1').status='fail'
    const output=await run(q,reply)
    assert.equal(output.candidate_id,choices.segmentation.includes(id)?'defer':id)
  }
  book.scopes.segmentation.allowEdits=false
  const blocked=review('lineage',stageRubric(book,'lineage','',true))
  assert.equal(blocked.rubric.allowEdits,true)
  assert.equal(blocked.rubric.allowCellEdits,false)
  assert.deepEqual(blocked.rubric.rules.map(r=>r.id),['G1','L1'])
  assert.deepEqual(blocked.candidates.map(c=>c.id),['link_3_8','unlink_3','keep','defer'])
  for(const id of choices.segmentation)await assert.rejects(run(blocked,answer(blocked,id)),failsWith(502))
  assert.equal((await run(blocked,answer(blocked,'unlink_3'))).candidate_id,'unlink_3')
})

test('wrong scopes, malformed rules, controls, oversized fields and excessive counts are rejected before dispatch',()=>{
  const row=(scope,text='规则')=>({scope,text})
  const list=(scope,n)=>Array.from({length:n},()=>row(scope))
  const deny=(stage,rubric)=>assert.throws(()=>review(stage,rubric),failsWith(400))
  deny('sam',{allowEdits:true,rules:[{scope:'global',enabled:false,text:'do-not-send-disabled'}]})
  for(const stage of Object.keys(STAGES)){
    for(const raw of [null,{}, {rules:[]}, {allowEdits:1,rules:[]},{allowEdits:true,rules:{}},
      {allowEdits:true,allowCellEdits:'false',rules:[]}])deny(stage,raw)
    for(const rules of [[null],[{}],[row('unknown')],[row(stage,1)],[row(stage,'  ')],[row(stage,'a'.repeat(321))],
      [row(stage,'x\0')],[row(stage,'u\u000b')],[row(stage,'a\ud800')],list(stage,9),list('global',9),list('case',2)]){
      deny(stage,{allowEdits:true,rules})
    }
  }
  deny('sam',{allowEdits:true,rules:[row('noise')]})
  deny('segmentation',{allowEdits:true,rules:[row('lineage')]})
  deny('lineage',{allowEdits:true,allowCellEdits:false,rules:[row('segmentation')]})
  const rules=[...list('global',8),...list('lineage',8),...list('segmentation',8),row('case','界'.repeat(320))]
  const legal=review('lineage',{allowEdits:true,rules}).rubric.rules
  assert.equal(legal.length,25)
  assert.equal(new Set(legal.map(r=>r.id)).size,25)
  deny('lineage',{allowEdits:true,rules:[...rules,row('case')]})
})

test('a missing, duplicate, unknown or malformed per-rule result cannot be accepted',async()=>{
  const q=review('sam',stageRubric(fixture(),'sam'))
  const correct=answer(q,'smaller')
  const [g,s]=correct.rubric_checks
  for(const checks of [undefined,null,{},[],[g],[g,g],[g,s,s],[g,null],[g,{...s,id:'N1'}],
    [g,{...s,status:'invalid'}],[g,{...s,note:' '}],[g,{...s,note:'a'.repeat(501)}],[g,{...s,extra:true}]]){
    await assert.rejects(run(q,{...correct,rubric_checks:checks}),failsWith(502))
  }
  await assert.rejects(run(q,{...correct,candidate_id:'not_offered'}),failsWith(502))
  await assert.rejects(run(q,{...correct,evidence_ids:['unknown']}),failsWith(502))
})

test('any fail or uncertain check routes an edit or keep to a human while retaining check details',async()=>{
  const q=review('sam',stageRubric(fixture(),'sam','本例补充'))
  for(const id of ['smaller','keep','defer'])for(const status of ['fail','uncertain'])for(const [index] of q.rubric.rules.entries()){
    const reply=answer(q,id)
    reply.rubric_checks[index].status=status
    const output=await run(q,reply)
    assert.equal(output.candidate_id,'defer')
    assert.deepEqual(output.rubric_checks,reply.rubric_checks)
    if(id!=='defer')assert.notEqual(output.reason,reply.reason)
  }
})

test('legacy reviews and all-disabled books retain the four-field response and enforce any edit lock',async()=>{
  const book=fixture()
  for(const scope of Object.values(book.scopes))for(const row of scope.rules)row.enabled=false
  book.scopes.sam.allowEdits=false
  for(const rubric of [undefined,stageRubric(book,'sam')]){
    const q=review('sam',rubric)
    const old=answer(q,rubric?'keep':'smaller')
    assert.equal(q.candidates.length,rubric?2:3)
    assert.equal(Object.keys(old).length,4)
    assert.deepEqual(await run(q,old,(body,input,schema)=>{
      assert(!schema.required.includes('rubric_checks'))
      assert(!schema.properties.rubric_checks)
      assert(!body.instructions.includes('rubric_checks'))
    }),old)
    await assert.rejects(run(q,{...old,rubric_checks:[]}),failsWith(502))
  }
})
