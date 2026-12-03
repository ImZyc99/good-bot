import {readFile,writeFile,copyFile,mkdtemp,rm,mkdir,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {build,root} from './build.mjs';
const values={};
try{for(const line of (await readFile(process.env.GOOD_BOT_ENV_FILE||path.join(root,'.env'),'utf8')).split(/\r?\n/)){const match=/^([A-Z_]+)=(.*)$/.exec(line.trim());if(match)values[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');}}catch{}
for(const name of ['VOLC_SPEECH_API_KEY','AI_API_KEY','AI_BASE_URL','AI_MODEL','AI_THINKING','AI_MAX_OUTPUT_TOKENS'])if(process.env[name])values[name]=process.env[name];
for(const name of ['VOLC_SPEECH_API_KEY','AI_API_KEY'])if(!values[name]||!/^[A-Za-z0-9._~+/=-]+$/.test(values[name])){console.error('Missing '+name+'. Fill .env using .env.example.');process.exit(1);}
const port=Number(process.env.GOOD_BOT_PORT||8787);if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid port');
const cli=process.env.GOOD_BOT_WRANGLER_CLI||path.join(root,'node_modules/wrangler/bin/wrangler.js');
try{await access(cli);}catch{console.error('Run npm ci before starting.');process.exit(1);}
const stage=await mkdtemp(path.join(tmpdir(),'good-bot-')),trial=randomBytes(24).toString('hex');
await build({destination:path.join(stage,'public'),voiceOrigin:'http://127.0.0.1:'+port,localToken:trial});
for(const name of ['worker.js','media.js','realtime.js'])await copyFile(path.join(root,'gateway',name),path.join(stage,name));
const config=(await readFile(path.join(root,'wrangler.toml'),'utf8')).replace('main = "gateway/worker.js"','main = "worker.js"').replace('directory = "./dist"','directory = "./public"');
await writeFile(path.join(stage,'wrangler.toml'),config);
let vars='TRIAL_TOKEN='+trial+'\n';
for(const name of ['VOLC_SPEECH_API_KEY','AI_API_KEY','AI_BASE_URL','AI_MODEL','AI_THINKING','AI_MAX_OUTPUT_TOKENS'])if(values[name]){if(/[\r\n]/.test(values[name]))throw new Error('Invalid configuration');vars+=name+'='+values[name]+'\n';}
await writeFile(path.join(stage,'.dev.vars'),vars,{mode:0o600});
const bootstrap='(()=>{const input=document.getElementById("trial-token");if(input){input.value='+JSON.stringify(trial)+';input.hidden=true;document.querySelector("label[for=trial-token]").hidden=true;}})();';
await writeFile(path.join(stage,'public/voice/local-session.js'),bootstrap,{mode:0o600});
const voice=path.join(stage,'public/voice/index.html');await writeFile(voice,(await readFile(voice,'utf8')).replace('</body>','<script src="./local-session.js"></script></body>'));
console.log('good bot: http://127.0.0.1:'+port+'/');
const child=spawn(process.execPath,[cli,'dev','--local','--ip','127.0.0.1','--port',String(port),'--show-interactive-dev-session=false'],{cwd:stage,stdio:'inherit',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
let cleaning=false;async function clean(){if(cleaning)return;cleaning=true;await rm(stage,{recursive:true,force:true});}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
child.on('exit',async code=>{await clean();process.exitCode=code||0;});child.on('error',async()=>{await clean();console.error('Could not start the backend.');process.exitCode=1;});
