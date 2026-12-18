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
// Checkpoint writes need the stored markdown and its revision. Pages that come back wrapped as
// quoted source material (agent-written pages) are not the stored text, so edits are never computed from them.
export function normalizeCheckpointPage(raw) {
 if (!raw||!str(raw.source_id)||!str(raw.slug)) return null;
 if (raw.quoted||(typeof raw.content==='string'&&raw.content.startsWith(QUOTED_PREFIX))) return {source_id:raw.source_id,slug:raw.slug,quoted:true};
 if (!str(raw.revision)||typeof raw.content!=='string') return null;
 return {source_id:raw.source_id,slug:raw.slug,revision:raw.revision,content:raw.content,deleted_at:raw.deleted_at??null};
}
const strings=v=>Array.isArray(v)?v.filter(x=>typeof x==='string'):[];
// Keep only the grant fields the checkpoint planner checks; drop client and token metadata.
export function normalizeCheckpointGrant(raw) {
 return {scopes:strings(raw?.scopes),read_sources:strings(raw?.read_sources),write_source:str(raw?.write_source)?raw.write_source:null,available_operations:strings(raw?.available_operations)};
}
