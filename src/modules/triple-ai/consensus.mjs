export function evaluateTripleConsensus(results,{quantConfluenceScore,riskGatePassed}={}) {
  const names=['claude','openai','gemini']; const byName=new Map(results.map(x=>[x.provider,x]));
  if(names.some(n=>byName.get(n)?.status!=='success')) return {status:'REJECTED',direction:'NO_TRADE',reason:'PROVIDER_UNAVAILABLE'};
  const votes=names.map(n=>byName.get(n).data);
  if(votes.some(v=>v.direction==='NO_TRADE'||!v.entry_valid||v.risk_level==='HIGH')) return {status:'REJECTED',direction:'NO_TRADE',reason:'AI_VETO_OR_RISK'};
  if(!votes.every(v=>v.direction===votes[0].direction)) return {status:'REJECTED',direction:'NO_TRADE',reason:'AI_DISAGREEMENT'};
  if(riskGatePassed!==true) return {status:'REJECTED',direction:'NO_TRADE',reason:'QUANT_RISK_GATE_NOT_PASSED'};
  if(!Number.isFinite(quantConfluenceScore)||quantConfluenceScore<80) return {status:'REJECTED',direction:'NO_TRADE',reason:'QUANT_CONFLUENCE_BELOW_80'};
  return {status:'CONFIRMED',direction:votes[0].direction,agreement:'3/3',minModelConfidence:Math.min(...votes.map(v=>v.confidence)),confidenceMeaning:'MODEL_REPORTED_SCORE_NOT_CALIBRATED_WIN_PROBABILITY'};
}