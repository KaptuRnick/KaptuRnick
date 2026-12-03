import { createRequire } from 'module'; const require=createRequire(import.meta.url);
const { chromium } = require('/opt/node-tools/node_modules/playwright');
import http from 'http'; import fs from 'fs'; import path from 'path';
const dir=path.dirname(new URL(import.meta.url).pathname);
const srv=http.createServer((q,r)=>{const p=path.join(dir,q.url.split('?')[0]);r.writeHead(200,{'content-type':p.endsWith('.js')?'text/javascript':'text/html'});r.end(fs.readFileSync(p));}).listen(0);
const port=srv.address().port;
const cpuOf=(pid)=>{try{const s=fs.readFileSync(`/proc/${pid}/stat`,'utf8').split(') ')[1].split(' ');return (+s[11]+ +s[12])/100;}catch{return 0}};
const chromeCpu=()=>{let t=0;for(const d of fs.readdirSync('/proc')){if(!/^\d+$/.test(d))continue;try{const c=fs.readFileSync(`/proc/${d}/cmdline`,'utf8');if(/headless_shell/.test(c))t+=cpuOf(d);}catch{}}return t;};
const N=60;
const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1080,height:1920},deviceScaleFactor:1});
await page.goto(`http://localhost:${port}/scene.html`);await page.waitForFunction('window.ready');
const cdp=await page.context().newCDPSession(page);
async function bench(label,fn){let f0=1000;const c0=chromeCpu();const t0=performance.now();let draw=0;
 for(let i=0;i<N;i++){const d=await page.evaluate(`window.drawFrame(${f0+i})`);draw+=d[0]+d[1];await fn();}
 const wall=(performance.now()-t0)/N, cpu=(chromeCpu()-c0)/N*1000;
 console.log(`${label.padEnd(34)} wall ${wall.toFixed(1)} ms/frame | in-page draw ${(draw/N).toFixed(1)} | chrome CPU ${cpu.toFixed(1)} ms/frame`);}
await bench('draw only (no capture)',async()=>{});
await bench('playwright jpeg q90',async()=>{await page.screenshot({type:'jpeg',quality:90});});
await bench('playwright png',async()=>{await page.screenshot({type:'png'});});
await bench('CDP jpeg q90',async()=>{await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:90});});
await bench('CDP jpeg q90 optimizeForSpeed',async()=>{await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:90,optimizeForSpeed:true});});
await bench('toDataURL in page (canvas readback)',async()=>{await page.evaluate(()=>document.querySelector('canvas').toDataURL('image/jpeg',0.9).length);});
await browser.close();srv.close();
