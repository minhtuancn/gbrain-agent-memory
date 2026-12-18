// Outputs a safe plan, never calls MCP or reads credentials.
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {readTrustedMapping,detectTrustedRepository} from '../core/trusted-local-mapping.mjs';
import {nativeRecallPlan} from '../core/native-recall-plan.mjs';
const [cwd=process.cwd(),manifest=join(homedir(),'.gbrain-agent-memory','project-map.json')]=process.argv.slice(2);
try{
 const mappings=await readTrustedMapping(resolve(manifest));
 const result=await nativeRecallPlan({cwd:resolve(cwd),mappings,detect:c=>detectTrustedRepository(c,mappings)});
 console.log(JSON.stringify(result));if(result.status!=='READY')process.exitCode=1;
}catch{
 console.log(JSON.stringify({status:'BLOCKED',reason:'LOCAL_MAPPING_INVALID_OR_MISSING'}));process.exitCode=1;
}
