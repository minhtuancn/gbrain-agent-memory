// Normalize only the documented fields; never retain identity or credential metadata.
export function normalizeGrant(raw) {
 if (!raw || !Array.isArray(raw.read_sources) || !Array.isArray(raw.scopes) || !raw.scopes.includes('read') || !Array.isArray(raw.available_operations) || !raw.available_operations.includes('get_page')) return {readSources:[]};
 return {readSources:raw.read_sources.filter(x=>typeof x==='string')};
}
export function normalizePage(raw) {
 if (!raw || raw.deleted_at || typeof raw.compiled_truth!=='string') return null;
 return {source_id:raw.source_id,slug:raw.slug,content:raw.compiled_truth};
}
