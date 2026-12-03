// usage: node bench.mjs <workers> <framesPerWorker> <mode: full|draw|shot> [saveDir] [x264preset] [crf]
import { createRequire } from 'module'; const require=createRequire(import.meta.url);
const { chromium } = require('/opt/node-tools/node_modules/playwright');
import { spawn } from 'child_process'; import http from 'http'; import fs from 'fs'; import path from 'path';
const [W=1,N=120,mode='full',saveDir='',preset='medium',crf='14']=process.argv.slice(2);
const dir=path.dirname(new URL(import.meta.url).pathname);
const srv=http.createServer((q,r)=>{const p=path.join(dir,q.url.split('?')[0]);r.writeHead(200,{'content-type':p.endsWith('.js')?'text/javascript':'text/html'});r.end(fs.readFileSync(p));}).listen(0);
const port=srv.address().port;
const cpuOf=(pid)=>{try{const s=fs.readFileSync(`/proc/${pid}/stat`,'utf8').split(') ')[1].split(' ');return (+s[11]+ +s[12]+ +s[13]+ +s[14])/100;}catch{return 0}};
const allCpu=(re)=>{let t=0;for(const d of fs.readdirSync('/proc')){if(!/^\d+$/.test(d))continue;try{const c=fs.readFileSync(`/proc/${d}/cmdline`,'utf8');if(re.test(c))t+=cpuOf(d);}catch{}}return t;};
const cpu0={chrome:allCpu(/headless_shell|chrome/),ff:0};
async function worker(id){
  const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
  const page=await browser.newPage({viewport:{width:1080,height:1920},deviceScaleFactor:1});
  await page.goto(`http://localhost:${port}/scene.html`);await page.waitForFunction('window.ready');
  const gl=await page.evaluate('window.glinfo');
  let ff=null; if(mode==='full'){ff=spawn('ffmpeg',['-loglevel','error','-y','-f','image2pipe','-c:v','mjpeg','-framerate','60','-i','-','-c:v','libx264','-preset',preset,'-crf',crf,'-pix_fmt','yuv420p',path.join(dir,`out${id}.mp4`)],{stdio:['pipe','inherit','inherit']});}
  const st={draw:0,gl:0,shot:0,write:0,bytes:0};
  for(let i=0;i<N;i++){const f=id*N+i;
    const [d,g]=await page.evaluate(`window.drawFrame(${f})`);st.draw+=d;st.gl+=g;
    if(mode==='draw')continue;
    const t0=performance.now();const buf=await page.screenshot({type:'jpeg',quality:90});st.shot+=performance.now()-t0;st.bytes+=buf.length;
    if(saveDir)fs.writeFileSync(path.join(saveDir,`f${String(f).padStart(5,'0')}.jpg`),buf);
    if(ff){const t1=performance.now();if(!ff.stdin.write(buf))await new Promise(r=>ff.stdin.once('drain',r));st.write+=performance.now()-t1;}
  }
  let ffcpu=0;
  if(ff){const pid=ff.pid;ff.stdin.end();ffcpu=await new Promise(r=>{let last=0;const iv=setInterval(()=>{const c=cpuOf(pid);if(c)last=c;},50);ff.on('exit',()=>{clearInterval(iv);r(last)});});}
  await browser.close();return {gl,st,ffcpu};
}
const t0=performance.now();
const rs=await Promise.all(Array.from({length:+W},(_,i)=>worker(i)));
const wall=(performance.now()-t0)/1000;const frames=W*N;
const chromeCpu=allCpu(/headless_shell|chrome/)-cpu0.chrome; // note: closed procs vanish; measured below differently
const agg=k=>rs.reduce((a,r)=>a+r.st[k],0)/frames;
console.log(JSON.stringify({mode,W:+W,N:+N,preset,crf,gl:rs[0].gl,wall:+wall.toFixed(2),fps:+(frames/wall).toFixed(2),
 ms_per_frame:{draw2d:+agg('draw').toFixed(1),webgl:+agg('gl').toFixed(1),screenshot:+agg('shot').toFixed(1),pipe_write:+agg('write').toFixed(1)},
 jpeg_kB:+(agg('bytes')/1024).toFixed(0),ffmpeg_cpu_s_per_frame:+(rs.reduce((a,r)=>a+r.ffcpu,0)/frames).toFixed(4)}));
srv.close();
