import {mkdir,readFile,writeFile,copyFile,readdir,rm} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function build({destination=path.join(root,'dist'),voiceOrigin=process.env.GOOD_BOT_PUBLIC_ORIGIN||'',localToken=''}={}){
 if(voiceOrigin){const u=new URL(voiceOrigin);if((u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))||u.pathname!=='/'||u.search||u.hash||u.username||u.password)throw new Error('GOOD_BOT_PUBLIC_ORIGIN must be one exact HTTP(S) origin.');voiceOrigin=u.origin;}
 await mkdir(destination,{recursive:true});
 async function tree(name){await mkdir(path.join(destination,name),{recursive:true});for(const e of await readdir(path.join(root,name),{withFileTypes:true})){const p=path.join(name,e.name);if(e.isDirectory())await tree(p);else if(p!=='safari/bootstrap.js'&&/\.(?:html|js|css|svg|webmanifest)$/.test(e.name))await copyFile(path.join(root,p),path.join(destination,p));}}
 for(const name of ['home','voice','shared','assets','safari'])await tree(name);
 for(const name of ['index.html','manifest.webmanifest','.nojekyll'])await copyFile(path.join(root,name),path.join(destination,name));
 const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
 for(const name of ['index.html','voice/index.html','safari/index.html']){
  const file=path.join(destination,name);
  await writeFile(file,(await readFile(file,'utf8')).replace(/((?:src|href)="[^"?]+\.(?:js|css))"/g,'$1?v='+version+'"'));
 }
 let script=await readFile(path.join(root,'momo-reader.user.js'),'utf8');
 const start='// BEGIN GOOD BOT MEDIA MODULES',end='// END GOOD BOT MEDIA MODULES';
 const modules=await Promise.all(['media-context.js','media-audio.js'].map(n=>readFile(path.join(root,'shared',n),'utf8')));
 script=script.slice(0,script.indexOf(start))+start+'\n'+modules.join('\n')+'\n'+script.slice(script.indexOf(end));
 script=script.replace(/const EXACT_VOICE_ORIGIN = ['"][^'"]*['"];/,'const EXACT_VOICE_ORIGIN = '+JSON.stringify(voiceOrigin)+';');
 await writeFile(path.join(destination,'momo-reader.user.js'),script);
 const {buildSafari}=await import('./build-safari.mjs');
 await buildSafari({destination,voiceOrigin});
 await writeFile(path.join(destination,'product-config.js'),'window.GOOD_BOT_CONFIG=Object.freeze('+JSON.stringify({voiceOrigin,...(localToken?{localToken}:{})})+');\n');
 return destination;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){await build();console.log('Built clean product to dist.');}
