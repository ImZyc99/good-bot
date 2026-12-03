import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function buildSafari({destination,voiceOrigin,siteURL='https://imzyc99.github.io/good-bot/'}) {
  if(!voiceOrigin.startsWith('https://'))return;
  const script=await readFile(path.join(destination,'momo-reader.user.js'),'utf8');
  const bootstrap=await readFile(path.join(root,'safari/bootstrap.js'),'utf8');
  const meta=`// ==UserScript==
// @name         good bot
// @namespace    https://imzyc99.github.io/good-bot/
// @version      0.15.8
// @description  轻点菜单，按住说话，在授权的网站上陪你阅读。
// @match        https://*/*
// @noframes
// @run-at       document-idle
// @inject-into  content
// @grant        GM.getValue
// @grant        GM.setValue
// ==/UserScript==`;
  const body=script.slice(script.indexOf('// ==/UserScript==')+'// ==/UserScript=='.length);
  const output=meta+'\n(async()=>{\n'+bootstrap+'\nif(!await configureGoodBotSafari('+JSON.stringify({siteURL,voiceOrigin})+'))return;\n'+body+'\n})();\n';
  await writeFile(path.join(destination,'good-bot-safari.user.js'),output);
}
