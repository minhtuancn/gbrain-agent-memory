// Pure policy helpers. No network, credentials, filesystem or implicit writes.
export function authorize({project,source,readSources=[],writeSource}, action) {
 if (!project || !source || project !== source || ['default','conversations'].includes(source)) return 'BLOCKED';
 if (action === 'read') return readSources.includes(source) ? 'PASS' : 'BLOCKED';
 if (action === 'write') return writeSource === source ? 'PASS' : 'BLOCKED';
 return 'BLOCKED';
}
export function checkpointDecision({authorized,previousHash,nextHash,expectedRevision,actualRevision}) {
 if (authorized !== 'PASS' || !nextHash || !expectedRevision || expectedRevision !== actualRevision) return 'BLOCKED';
 return previousHash === nextHash ? 'UNCHANGED' : 'READY';
}
