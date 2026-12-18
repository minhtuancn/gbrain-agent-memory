import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {scanText,parseOperatorPatterns} from '../core/public-scan.mjs';
// Fixtures are assembled at runtime so this file itself stays clean.
const j=(...p)=>p.join('');
const cases={
 PRIVATE_KEY:j('-----BEGIN ','OPENSSH PRIVATE',' KEY-----'),
 GITHUB_TOKEN:j('gh','p_','a'.repeat(36)),
 SLACK_TOKEN:j('xo','xb-','1234567890-abc'),
 AWS_ACCESS_KEY:j('AK','IA','ABCDEFGHIJKLMNOP'),
 API_KEY:j('s','k-','A'.repeat(40)),
 JWT:j('ey','J','a'.repeat(12),'.ey','J','b'.repeat(12),'.','c'.repeat(12)),
 PRIVATE_IPV4:j('19','2.168.','1.20'),
 URL_CREDENTIAL:j('https://','op:pw','@','internal.corp','/mcp'),
};
for(const [rule,text] of Object.entries(cases))assert.deepEqual(scanText('ok\n'+text),[{line:2,rule}],rule);
for(const clean of ['https://user:password@example.org/mcp','http://127.0.0.1:8080','/(?:ghp_|github_pat_|BEGIN PRIVATE KEY)/','sk-short','10.5 seconds'])assert.deepEqual(scanText(clean),[],clean);
const extra=parseOperatorPatterns('# private hosts\n\\.corp-only\\.lan\n');
assert.deepEqual(scanText('see db.corp-only.lan',{extra}),[{line:1,rule:'OPERATOR_PATTERN_1'}]);
assert.throws(()=>parseOperatorPatterns('a'.repeat(201)));
const root=fileURLToPath(new URL('..',import.meta.url));
const out=execFileSync(process.execPath,['scripts/public-scan.mjs',root],{cwd:root}).toString();
assert.match(out,/PASS/);
console.log('Public scan: rules, reserved fixtures, operator patterns and clean tree PASS');
