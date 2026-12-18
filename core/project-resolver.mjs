// Exact repository identifiers supplied by a trusted local configuration.
export function resolveProject(repository, mappings) {
 if (typeof repository !== 'string' || !repository || !Array.isArray(mappings)) return null;
 const matches = mappings.filter(x => x && x.repository === repository);
 if (matches.length !== 1) return null;
 const {project,source} = matches[0];
 if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(project) || project !== source || ['default','conversations'].includes(source)) return null;
 return {project,source};
}
