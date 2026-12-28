// No file paths, credentials, output schemas or endpoints come from the model.
// Keep this interface independent of the browser's geometry/editing state.
const OPENAI = 'https://api.openai.com/v1'
// https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
// Both billing modes use one stateless, streamed Responses request per review.
import { STAGES, reviewPrompt, normalizedRubric, allowedCandidate, isCellEdit } from './prompts.mjs'

export class ServiceError extends Error {
  constructor(status, message, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

export function requireInput(ok, message) {
  if (!ok) throw new ServiceError(400, message)
}

export function providerName(name) {
  requireInput(name === 'api' || name === 'chatgpt', '请选择 API Key 或 ChatGPT 账号作为推理方式。')
  return name
}

const text = (v, n) => typeof v === 'string' && v.length <= n && !v.includes('\0')
const identifier = v => text(v, 128) && /^[A-Za-z0-9_.:/-]+$/.test(v)

function validateImage(data) {
  requireInput(text(data, 8 * 1024 * 1024), '单张证据图过大或缺失。请缩小截图。')
  const comma = data.indexOf(',')
  const type = data.substring(0, comma)
  const payload = data.substring(comma + 1)
  const jpeg = type === 'data:image/jpeg;base64'
  requireInput(jpeg || type === 'data:image/png;base64', '证据图必须是本地 PNG 或 JPEG，不支持外部链接或原始堆栈。')
  requireInput(payload.length % 4 === 0 && /^[a-zA-Z0-9+/]+={0,2}$/.test(payload), '图像编码无效。')
  const head = Buffer.from(payload.slice(0, 16), 'base64')
  requireInput(jpeg ? head[0] === 255 && head[1] === 216 && head[2] === 255 :
    head.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', '证据图数据与格式不符。')
  return data
}

// A shape proposal is a displacement on an indexed image. The browser keeps
// the actual vertex positions, labels, locks and transforms private.
function validateBoundaries(rows=[],stage,candidates,images,rubric) {
  const shapes=candidates.filter(c=>c.id.startsWith('shape_'))
  const sam=stage==='sam',limit=sam?1:['segmentation','lineage'].includes(stage)?2:0
  requireInput(Array.isArray(rows)&&rows.length<=limit&&shapes.length<=limit,
    '本步骤的局部调整目标数量无效。')
  const bindings=new Map()
  for(const candidate of shapes){
    const cell=/^shape_cell_([01])_([1-9]\d*)$/.exec(candidate.id)
    requireInput(sam?candidate.id==='shape_sam':cell&&Number.isSafeInteger(Number(cell[2])),
      '局部边界候选与步骤或细胞编号不符。')
    bindings.set(candidate.id,sam?'anchors_sam':'anchors_'+cell[1]+'_'+cell[2])
  }
  const enabled=[]
  for(const row of rows){
    requireInput(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===4,
      '局部边界参数格式不正确。')
    const {candidate_id,image_id,count,step_um}=row
    requireInput(bindings.has(candidate_id)&&bindings.get(candidate_id)===image_id&&images.some(v=>v.id===image_id),
      '局部边界缺少匹配的编号证据图，或目标重复。')
    requireInput(count===(sam?20:12)&&Number.isFinite(step_um)&&step_um>0&&step_um<=3,
      '局部边界的锚点数量或位移步长不正确。')
    bindings.delete(candidate_id)
    if(allowedCandidate(candidate_id,rubric))enabled.push({candidate_id,image_id,count,step_um})
  }
  requireInput([...bindings.keys()].every(id=>!allowedCandidate(id,rubric)),
    '缺少本次局部调整的锚点说明。')
  return enabled
}

// Select only allowed fields so local edits and auth configuration cannot be
// silently forwarded by a larger object supplied by a client.
export function validateReview(body) {
  const {provider, model, case_id, revision, stage, context, candidates, images, consent} = body
  requireInput(consent === true, '联网判断前请确认允许发送本次证据图。')
  providerName(provider)
  requireInput(identifier(model) && model[0] !== '/', '模型名称为空或格式不正确。')
  requireInput(identifier(case_id) && Number.isSafeInteger(revision) && revision >= 0, '任务 ID 或修订号不正确。')
  requireInput(typeof stage === 'string' && Object.hasOwn(STAGES, stage), '未知复核环节。')
  requireInput(text(context, 6000), '复核上下文应为不超过 6000 字的文本。')
  const list = (items, max, what) => {
    requireInput(Array.isArray(items) && items.length && items.length <= max, what + '数量应为 1–' + max + '。')
    requireInput(items.every(v => identifier(v?.id)) && new Set(items.map(v => v.id)).size === items.length, what + ' ID 非法或重复。')
  }
  list(images, 12, '证据图')
  list(candidates, 24, '候选')
  requireInput(['keep','defer'].every(id => candidates.some(c => id === c.id)), '缺少保持原样或交由人工复核的候选。')
  let rubric
  try { rubric=normalizedRubric(body.rubric,stage) }
  catch(e){throw new ServiceError(400,e.message)}
  const boundaries=validateBoundaries(body.boundaries,stage,candidates,images,rubric)
  return {
    provider, model, case_id, revision, stage, context, rubric,
    ...(boundaries.length?{boundaries}:{}),
    images: images.map(({id, caption, data}) => {
      requireInput(text(caption, 1000), '图片说明应为不超过 1000 字的文本。')
      return {id, caption, data: validateImage(data)}
    }),
    candidates: candidates.filter(c=>allowedCandidate(c.id,rubric)).map(({id,label}) => {
      requireInput(text(label, 1000) && label.trim(), '请提供不超过 1000 字的候选说明。')
      return {id, label}
    })
  }
}

function inferenceBody(review) {
  const {case_id, revision, stage, context, candidates, images, model, rubric,boundaries=[]} = review
  const content = [{type:'input_text', text:JSON.stringify({
    case_id, revision, stage, context, rubric, candidates, ...(boundaries.length?{boundaries}:{}),
    images:images.map(({id,caption}) => ({id,caption}))
  })}]
  for (const {id, data} of images) {
    content.push({type:'input_text',text:'证据图 '+id}, {type:'input_image',image_url:data,detail:'high'})
  }
  const extra=rubric.rules.length ? {rubric_checks:{type:'array',items:{
    type:'object',additionalProperties:false,required:['id','status','note'],properties:{
      id:{type:'string',enum:rubric.rules.map(r=>r.id)},status:{type:'string',enum:['pass','fail','uncertain']},note:{type:'string'}
    }
  }}} : {}
  if(boundaries.length)extra.moves={type:'array',items:{
    type:'object',additionalProperties:false,required:['point','steps'],properties:{
      point:{type:'integer',enum:Array.from({length:boundaries[0].count},(_,i)=>i+1)},
      steps:{type:'integer',enum:[-3,-2,-1,1,2,3]}
    }
  }}
  return {
    model, store:false, stream:true,
    instructions:reviewPrompt(stage,rubric,boundaries),
    input:[{role:'user',content}],
    text:{format:{type:'json_schema', name:'microscopy_review', strict:true, schema:{
      type:'object', additionalProperties:false,
      required:['candidate_id','reason','next_check','evidence_ids',...Object.keys(extra)],
      properties:{
        ...extra,candidate_id:{type:'string',enum:candidates.map(v => v.id)},
        reason:{type:'string'}, next_check:{type:'string'},
        evidence_ids:{type:'array',items:{type:'string',enum:images.map(v => v.id)}}
      }
    }}}
  }
}

function validateMoves(result,boundaries,stage) {
  const target=boundaries.find(b=>b.candidate_id===result.candidate_id)
  const {moves}=result
  const invalid=()=>{throw new ServiceError(502,'局部调整的点号、步数、范围或编号图引用无效。未修改轮廓，请重新判断或人工复核。')}
  if(!Array.isArray(moves))invalid()
  if(!target){
    if(moves.length||result.candidate_id.startsWith('shape_'))invalid()
    return
  }
  if(!result.evidence_ids.includes(target.image_id)||!moves.length||moves.length>4)invalid()
  const n=target.count,span=stage==='sam'?6:4
  const points=moves.map(m=>{
    if(!m||typeof m!=='object'||Object.keys(m).length!==2||
       !Number.isInteger(m.point)||m.point<1||m.point>n||
       !Number.isInteger(m.steps)||!m.steps||Math.abs(m.steps)>3)invalid()
    return m.point
  })
  // Start a clockwise window at each moved point so edits around point 1
  // and the last index obey the same locality constraint as every other arc.
  if(new Set(points).size!==points.length||
     !points.some(start=>points.every(p=>(p-start+n)%n<span)))invalid()
}

function validateSuggestion(raw, review) {
  let v
  try { v = JSON.parse(raw) } catch {}
  const refs = v?.evidence_ids
  const rules=review.rubric.rules,boundaries=review.boundaries||[]
  const fields=4+(rules.length?1:0)+(boundaries.length?1:0)
  if (!v || Object.keys(v).length !== fields || !review.candidates.some(c => c.id === v.candidate_id) ||
      !text(v.reason,1000) || !v.reason.trim() || !text(v.next_check,1000) || !v.next_check.trim() ||
      !Array.isArray(refs) || !refs.length || refs.length > review.images.length ||
      refs.some(id => !review.images.some(i => i.id === id)) || new Set(refs).size !== refs.length) {
    throw new ServiceError(502,'返回的候选、证据或解释不符合当前任务，未采纳。请人工复核。')
  }
  if(boundaries.length)validateMoves(v,boundaries,review.stage)
  if(rules.length){
    const checks=v.rubric_checks
    if(!Array.isArray(checks)||checks.length!==rules.length||
       !rules.every(r=>checks.some(c=>c?.id===r.id))||checks.some(c=>
         !c||Object.keys(c).length!==3||!['pass','fail','uncertain'].includes(c.status)||!text(c.note,500)||!c.note.trim()))
      throw new ServiceError(502,'未收到完整的逐条规则核查，已停止采纳。请重新判断或人工复核。')
    v.rubric_checks=rules.map(r=>checks.find(c=>c.id===r.id))
    if(v.candidate_id!=='defer' && rules.some((r,i)=>v.rubric_checks[i].status!=='pass' &&
      !(review.stage==='lineage'&&r.scope==='segmentation'&&!isCellEdit(v.candidate_id)))){
      v.candidate_id='defer'
      if(boundaries.length)v.moves=[]
      v.reason='至少一条适用规则未通过或证据不足，程序已拦下建议。请逐条核对后人工判断。'
    }
  }
  return v
}

function apiFailure(status, code, provider) {
  // Do not pass raw upstream error detail, headers, tokens or image data to the UI.
  const plan = provider === 'chatgpt'
  if (['subscription_sharing_usage_limit_exceeded','insufficient_quota'].includes(code))
    return new ServiceError(429, plan ? '本次 ChatGPT 套餐使用已达限额，请查看用量或继续离线复核。' : 'API 可用额度不足，请核对计费及限额。', 'quota')
  if (code === 'subscription_sharing_user_not_eligible')
    return new ServiceError(403, '当前账号、工作区或策略不支持 ChatGPT 套餐推理。请检查账号资格。', 'ineligible')
  if (status === 503 || ['subscription_sharing_usage_unavailable','subscription_sharing_user_unavailable'].includes(code))
    return new ServiceError(503,'服务暂时不可用，请稍后重试。')
  if (status === 401 || code === 'invalid_api_key' || code === 'subscription_sharing_invalid_user')
    return new ServiceError(401, plan ? '无法验证 ChatGPT 套餐权限。请检查所选账号和授权。' : 'API Key 验证失败，请重新设置。')
  if (status === 429 || code === 'rate_limit_exceeded')
    return new ServiceError(429, '调用受到限流，请稍后重试或继续离线复核。')
  if (status === 403 || status === 404 || code === 'model_not_found')
    return new ServiceError(403,'当前账号无权使用此模型或服务，请查看可用模型和授权。')
  if (status === 400 || status === 422 || ['unsupported_parameter','subscription_sharing_unsupported_capability'].includes(code))
    return new ServiceError(422,'模型未接受本次请求。请选支持多图输入和结构化输出的模型，或缩减证据图。')
  return new ServiceError(502,'模型服务暂时不可用，未采纳任何结果。请稍后再试。')
}

function upstreamError(res, data, provider, streamed=false) {
  const source = data?.response?.error || data?.error || (streamed ? data : undefined)
  const error = apiFailure(streamed ? undefined : res.status, source?.code, provider)
  // A direct admission error may contain only detail. Retain diagnostic
  // identifiers but never include raw error messages, response bodies or URLs.
  const requestId = res.headers?.get('x-request-id')
  const diagnostic = {
    http_status:res.status,
    shape:streamed ? 'stream' : data?.error ? 'error' : data?.detail ? 'detail' : 'unknown'
  }
  if (typeof source?.code==='string' && /^[a-z_][a-z0-9_]{0,100}$/.test(source.code)) diagnostic.code=source.code
  if (typeof source?.param==='string' && /^[a-z_][a-z0-9_.\[\]]{0,100}$/.test(source.param)) diagnostic.param=source.param
  if (typeof requestId==='string' && /^req_[a-z0-9_-]{1,128}$/i.test(requestId)) diagnostic.request_id=requestId
  error.diagnostic=diagnostic
  return error
}

async function dispatch(route, token, provider, signal, fetchImpl, body) {
  const request = {
    method: body ? 'POST' : 'GET', redirect:'error', signal,
    headers: {Authorization:'Bearer '+token, Accept:body ? 'text/event-stream' : 'application/json'}
  }
  if (body) {
    request.headers['Content-Type'] = 'application/json'
    request.body = JSON.stringify(body)
  }
  const res = await fetchImpl(OPENAI + route, request)
  if (!res.ok) {
    let data
    try { data = await res.json() } catch {}
    throw upstreamError(res, data, provider)
  }
  return res
}

export async function listModels({token,provider,fetchImpl,signal}) {
  const res = await dispatch('/models',token,provider,signal,fetchImpl)
  const catalog = await res.json()
  const chat = provider === 'chatgpt'
  const data = chat ? catalog?.models : catalog?.data
  if (!Array.isArray(data)) throw new ServiceError(502,'模型列表格式异常。')
  if (!chat) return {models:[...new Set(data.map(row => row?.id).filter(identifier))].sort()}
  // ChatGPT account catalogs use slugs rather than API project model IDs.
  const rows = data.filter(v => v?.visibility === 'list' && identifier(v.slug))
  return {
    models:[...new Set(rows.map(v => v.slug))],
    display:Object.fromEntries(rows.map(v => [v.slug,text(v.display_name,256) && v.display_name || v.slug]))
  }
}

// Streaming transport for both providers. Deltas alone never constitute a
// completed decision. A terminal failure can follow otherwise valid deltas.
async function completedText(response, provider) {
  const interrupted = () => new ServiceError(502,'推理中断或缺少完成事件，未使用部分结果。')
  const refused = () => new ServiceError(422,'模型未能提供判断，已保留原方案，请人工检查。')
  if (!response.body) throw interrupted()
  const decoder = new TextDecoder()
  let partial = '', deltas = '', size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 8*1024*1024) throw interrupted()
    partial += decoder.decode(chunk,{stream:true})
    let cut
    while ((cut = /\r?\n\r?\n/.exec(partial))) {
      const block = partial.slice(0,cut.index)
      partial = partial.slice(cut.index+cut[0].length)
      const data = block.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n')
      if (!data || data === '[DONE]') continue
      let e
      try { e = JSON.parse(data) } catch { throw interrupted() }
      if (e?.type === 'response.failed' || e?.type === 'error')
        throw upstreamError(response,e,provider,true)
      if (e?.type === 'response.incomplete' || e?.type === 'response.cancelled') throw interrupted()
      if (e?.type?.startsWith('response.refusal.')) throw refused()
      if (e?.type === 'response.output_text.delta' && typeof e.delta === 'string') deltas += e.delta
      if (e?.type === 'response.completed') {
        const r = e.response
        if (!r || (r.status && r.status !== 'completed') || r.error || r.incomplete_details) throw interrupted()
        const msgs = (r.output||[]).filter(o=>o.type==='message')
        if (msgs.some(m=>m.status && m.status!=='completed')) throw interrupted()
        const parts = msgs.flatMap(m=>m.content||[])
        if (parts.some(p=>p.type==='refusal')) throw refused()
        const output=parts.filter(p=>p.type==='output_text').map(p=>p.text).join('')
        return output || deltas
      }
    }
  }
  throw interrupted()
}

export async function infer(review,{token,signal,fetchImpl}) {
  if(review.rubric===undefined)review={...review,rubric:normalizedRubric(undefined,review.stage)}
  const res = await dispatch('/responses', token, review.provider, signal, fetchImpl, inferenceBody(review))
  return validateSuggestion(await completedText(res,review.provider), review)
}
