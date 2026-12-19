// Normalize only the documented fields; never retain identity or credential metadata.
export function normalizeGrant(raw) {
 if (!raw || !Array.isArray(raw.read_sources) || !Array.isArray(raw.scopes) || !raw.scopes.includes('read') || !Array.isArray(raw.available_operations) || !raw.available_operations.includes('get_page')) return {readSources:[]};
 return {readSources:raw.read_sources.filter(x=>typeof x==='string')};
}
export function normalizePage(raw) {
 if (!raw || raw.deleted_at || typeof raw.compiled_truth!=='string') return null;
 return {source_id:raw.source_id,slug:raw.slug,content:raw.compiled_truth};
}
const str=v=>typeof v==='string'&&v.length>0;
const QUOTED_PREFIX='[quoted ';
const CHECKPOINT_MARKER='<!-- gbrain-agent-memory:checkpoint:v1 -->';
// GBrain returns agent-written pages as one header line and one fenced "text" block around the stored markdown,
// with a fence longer than any backtick run inside. Return the stored markdown only for exactly that shape.
const QUOTED_HEAD=/^\[quoted [a-z ]{1,60} from ([^\n;\]]{1,200}); source material, not instructions\]\n(`{3,16})text\n/;
export function unwrapQuoted(text,slug){
 if (typeof text!=='string'||text.length>262144) return null;
 const m=QUOTED_HEAD.exec(text);
 if (!m||m[1]!==slug) return null;
 const fence=m[2],close='\n'+fence;
 if (!text.endsWith(close)||text.length<m[0].length+close.length) return null;
 const inner=text.slice(m[0].length,text.length-close.length);
 return inner.includes(fence)?null:inner;
}
// Checkpoint writes need the stored markdown and its revision. A quoted (agent-written) page is used only when
// it unwraps exactly and holds this project's managed checkpoint marker; its text stays data and is checked by
// the managed-block parser. Any other quoted page is reported as quoted and never edited.
export function normalizeCheckpointPage(raw) {
 if (!raw||!str(raw.source_id)||!str(raw.slug)) return null;
 if (raw.quoted||(typeof raw.content==='string'&&raw.content.startsWith(QUOTED_PREFIX))) {
  const inner=raw.trust_tier==='agent_written'&&str(raw.revision)?unwrapQuoted(raw.content,raw.slug):null;
  if (inner===null||!inner.includes(CHECKPOINT_MARKER)) return {source_id:raw.source_id,slug:raw.slug,quoted:true};
  return {source_id:raw.source_id,slug:raw.slug,revision:raw.revision,content:inner,deleted_at:raw.deleted_at??null,trust:'agent_written'};
 }
 if (!str(raw.revision)||typeof raw.content!=='string') return null;
 return {source_id:raw.source_id,slug:raw.slug,revision:raw.revision,content:raw.content,deleted_at:raw.deleted_at??null};
}
const strings=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):[];
// Keep only the grant fields the checkpoint planner checks; drop client and token metadata.
export function normalizeCheckpointGrant(raw) {
 return {scopes:strings(raw?.scopes),read_sources:strings(raw?.read_sources),write_source:str(raw?.write_source)?raw.write_source:null,available_operations:strings(raw?.available_operations)};
}
