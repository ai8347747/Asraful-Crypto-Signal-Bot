const DEFAULT_TIMEOUT_MS = 15000;
function timeoutSignal(ms = DEFAULT_TIMEOUT_MS) { return AbortSignal.timeout(ms); }
function extractJson(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('EMPTY_MODEL_RESPONSE');
  const cleaned = text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('INVALID_MODEL_JSON');
  return JSON.parse(cleaned.slice(start,end+1));
}
async function requestJson(url, options, provider) {
  const response = await fetch(url, options);
  const body = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(String(body?.error?.message || body?.error || `${provider}_HTTP_${response.status}`).slice(0,300));
  return body;
}
function makePrompt(snapshot) {
  return [
    'You are an independent risk-focused cryptocurrency market analyst.',
    'Analyze ONLY the supplied market snapshot. Never invent missing data.',
    'Return one JSON object with direction, confidence, trend, entry_valid, risk_level, invalidation_reason, reasoning, data_timestamp.',
    'direction: LONG, SHORT, or NO_TRADE. confidence: integer 0..100, not calibrated win probability.',
    'trend: BULLISH, BEARISH, or NEUTRAL. entry_valid: boolean. risk_level: LOW, MEDIUM, or HIGH.',
    'If incomplete, stale, contradictory or unsafe, return NO_TRADE and entry_valid=false.',
    `Snapshot: ${JSON.stringify(snapshot)}`
  ].join('\n');
}
export function validateProviderResult(data,snapshot) {
  if (!data || !['LONG','SHORT','NO_TRADE'].includes(data.direction)) throw new Error('INVALID_DIRECTION');
  if (!Number.isInteger(data.confidence) || data.confidence<0 || data.confidence>100) throw new Error('INVALID_CONFIDENCE');
  if (!['BULLISH','BEARISH','NEUTRAL'].includes(data.trend)) throw new Error('INVALID_TREND');
  if (typeof data.entry_valid!=='boolean' || !['LOW','MEDIUM','HIGH'].includes(data.risk_level)) throw new Error('INVALID_RISK_FIELDS');
  if (typeof data.reasoning!=='string' || typeof data.data_timestamp!=='string') throw new Error('INVALID_RESPONSE_FIELDS');
  const st=Date.parse(snapshot.timestamp), rt=Date.parse(data.data_timestamp);
  if (!Number.isFinite(st)||!Number.isFinite(rt)||Math.abs(rt-st)>300000) throw new Error('TIMESTAMP_MISMATCH');
  return {direction:data.direction,confidence:data.confidence,trend:data.trend,entry_valid:data.entry_valid,risk_level:data.risk_level,
    invalidation_reason:typeof data.invalidation_reason==='string'?data.invalidation_reason.slice(0,500):null,
    reasoning:data.reasoning.slice(0,1500),data_timestamp:data.data_timestamp};
}
export async function askClaude(snapshot,env=process.env) {
  if (!env.ANTHROPIC_API_KEY||!env.ANTHROPIC_MODEL) throw new Error('CLAUDE_NOT_CONFIGURED');
  const b=await requestJson('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01'},
    body:JSON.stringify({model:env.ANTHROPIC_MODEL,max_tokens:700,system:'Return valid JSON only.',messages:[{role:'user',content:makePrompt(snapshot)}]}),signal:timeoutSignal(Number(env.TRIPLE_AI_TIMEOUT_MS)||DEFAULT_TIMEOUT_MS)},'CLAUDE');
  return validateProviderResult(extractJson((b.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('\n')),snapshot);
}
export async function askOpenAI(snapshot,env=process.env) {
  if (!env.OPENAI_API_KEY||!env.OPENAI_MODEL) throw new Error('OPENAI_NOT_CONFIGURED');
  const b=await requestJson('https://api.openai.com/v1/responses',{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${env.OPENAI_API_KEY}`},
    body:JSON.stringify({model:env.OPENAI_MODEL,instructions:'Return valid JSON only.',input:makePrompt(snapshot)}),signal:timeoutSignal(Number(env.TRIPLE_AI_TIMEOUT_MS)||DEFAULT_TIMEOUT_MS)},'OPENAI');
  const out=(b.output||[]).flatMap(i=>i.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('\n');
  return validateProviderResult(extractJson(b.output_text||out),snapshot);
}
export async function askGemini(snapshot,env=process.env) {
  if (!env.GEMINI_API_KEY||!env.GEMINI_MODEL) throw new Error('GEMINI_NOT_CONFIGURED');
  const model=encodeURIComponent(env.GEMINI_MODEL);
  const b=await requestJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':env.GEMINI_API_KEY},
    body:JSON.stringify({contents:[{role:'user',parts:[{text:makePrompt(snapshot)}]}],generationConfig:{responseMimeType:'application/json',temperature:0.1}}),signal:timeoutSignal(Number(env.TRIPLE_AI_TIMEOUT_MS)||DEFAULT_TIMEOUT_MS)},'GEMINI');
  return validateProviderResult(extractJson((b.candidates?.[0]?.content?.parts||[]).map(x=>x.text||'').join('\n')),snapshot);
}
