import { createRequire } from 'module'; const require=createRequire(import.meta.url);
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const r=[];for(let i=0;i<5;i++){const t0=performance.now();const b=await chromium.launch();const t1=performance.now();const p=await b.newPage({viewport:{width:1080,height:1920}});await p.setContent('<canvas id=c width=1080 height=1920></canvas><script>const x=c.getContext("2d");x.fillStyle="#fc0";x.fillRect(0,0,1080,1920)</script>');const t2=performance.now();await p.screenshot({type:'jpeg',quality:90});const t3=performance.now();await b.close();r.push([t1-t0,t2-t1,t3-t2].map(v=>Math.round(v)));}
console.log('launch / newPage+content / 1 jpeg screenshot [ms]:',JSON.stringify(r));
// warm: same browser, new page each time
const b=await chromium.launch();const w=[];for(let i=0;i<5;i++){const t0=performance.now();const p=await b.newPage({viewport:{width:1080,height:1920}});await p.setContent('<canvas id=c width=1080 height=1920></canvas><script>const x=c.getContext("2d");x.fillStyle="#fc0";x.fillRect(0,0,1080,1920)</script>');await p.screenshot({type:'jpeg',quality:90});await p.close();w.push(Math.round(performance.now()-t0));}
console.log('warm browser: newPage+content+jpeg [ms]:',JSON.stringify(w));await b.close();
