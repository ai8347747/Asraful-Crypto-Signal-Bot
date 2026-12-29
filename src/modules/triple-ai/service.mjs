import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {askClaude,askOpenAI,askGemini} from './providers.mjs';
import {evaluateTripleConsensus} from './consensus.mjs';
const providers=[['claude',askClaude],['openai',askOpenAI],['gemini',askGemini]];
function validateSnapshot(s) {
  if(!s||typeof s!=='object'||Array.isArray(s)) throw new Error('INVALID_SNAPSHOT');
  if(typeof s.symbol!=='string'||!/^[A-Z0-9:_-]{2,30}$/i.test(s.symbol)) throw new Error('INVALID_SYMBOL');
  if(typeof s.timeframe!=='string'||s.timeframe.length>10) throw new Error('INVALID_TIMEFRAME');
  if(!Number.isFinite(s.currentPrice)||s.currentPrice<=0) throw new Error('INVALID_CURRENT_PRICE');
  const t=Date.parse(s.timestamp), age=Date.now()-t;
  if(!Number.isFinite(t)||age < -30000||age>(Number(process.env.TRIPLE_AI_MAX_SNAPSHOT_AGE_MS)||90000)) throw new Error('STALE_OR_FUTURE_MARKET_DATA');
}
async function audit(record) {
  const dir=process.env.DATA_DIR||path.join(process.cwd(),'data');
  await fs.mkdir(dir,{recursive:true});
  await fs.appendFile(path.join(dir,'triple-ai-audit.jsonl'),JSON.stringify(record)+'\n',{mode:0o600});
}
export function getTripleAiStatus(env=process.env) {
  const configured={claude:Boolean(env.ANTHROPIC_API_KEY&&env.ANTHROPIC_MODEL),openai:Boolean(env.OPENAI_API_KEY&&env.OPENAI_MODEL),gemini:Boolean(env.GEMINI_API_KEY&&env.GEMINI_MODEL)};
  return {enabled:env.TRIPLE_AI_ENABLED==='true',mode:env.TRIPLE_AI_MODE||'disabled',configured,
    ready:env.TRIPLE_AI_ENABLED==='true'&&env.TRIPLE_AI_MODE==='production'&&Object.values(configured).every(Boolean)&&Boolean(env.TRIPLE_AI_ACCESS_TOKEN),
    autoExecution:false};
}
export async function analyzeWithTripleAi(input,env=process.env) {
  if(!getTripleAiStatus(env).ready) throw new Error('TRIPLE_AI_NOT_READY_ALL_KEYS_MODE_AND_ACCESS_TOKEN_REQUIRED');
  validateSnapshot(input.snapshot);
  const startedAt=new Date().toISOString();
  const results=await Promise.all(providers.map(async([provider,fn])=>{try{return {provider,status:'success',data:await fn(input.snapshot,env)}}catch(e){return {provider,status:'error',error:String(e?.message||'PROVIDER_ERROR').slice(0,300)}}}));
  const consensus=evaluateTripleConsensus(results,{quantConfluenceScore:input.quantConfluenceScore,riskGatePassed:input.riskGatePassed});
  const record={id:randomUUID(),startedAt,completedAt:new Date().toISOString(),symbol:input.snapshot.symbol,timeframe:input.snapshot.timeframe,providers:results,consensus,autoExecution:false};
  await audit(record); return record;
}