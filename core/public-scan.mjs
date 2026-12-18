// Heuristic public-content gate. It reduces accidental leaks; it is not a complete secret detector.
const RESERVED=/(?:^|\.)(?:example\.(?:org|com|net)|example|invalid|test|localhost)$/i;
const RULES=[
 ['PRIVATE_KEY',/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
 ['GITHUB_TOKEN',/\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
 ['SLACK_TOKEN',/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
 ['AWS_ACCESS_KEY',/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
 ['API_KEY',/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
 ['JWT',/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/],
 ['PRIVATE_IPV4',/\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
];
const URL_CRED=/\bhttps?:\/\/[^\s\/:@'"]+:[^\s\/@'"]+@([A-Za-z0-9.-]+)/g;
export function scanText(text,{extra=[]}={}){
 if(typeof text!=='string')throw new TypeError('text');
 const findings=[],rules=[...RULES,...extra.map((re,i)=>['OPERATOR_PATTERN_'+(i+1),re])];
 text.split('\n').forEach((line,i)=>{
  for(const [rule,re] of rules)if(re.test(line))findings.push({line:i+1,rule});
  for(const m of line.matchAll(URL_CRED))if(!RESERVED.test(m[1]))findings.push({line:i+1,rule:'URL_CREDENTIAL'});
 });
 return findings;
}
// Operator patterns come from a private local file (one regex per line), never from the repository.
export function parseOperatorPatterns(text){
 return text.split('\n').map(l=>l.trim()).filter(l=>l&&!l.startsWith('#')).slice(0,200).map(l=>{
  if(l.length>200)throw new Error('Operator pattern too long');
  return new RegExp(l,'i');
 });
}
