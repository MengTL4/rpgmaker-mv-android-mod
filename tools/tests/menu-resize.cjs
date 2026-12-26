// Run from repository root with playwright-core installed. CHROME_PATH overrides the browser path.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),fs=require('fs'),path=require('path');
const dir=path.resolve('shared/mod/www/mod');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
 for(const file of [dir+'/vendor/naive-ui.prod.js']){
 const p=await browser.newPage({viewport:{width:900,height:410}});p.on('pageerror',e=>console.log('page error',e.message.slice(0,150)));
 await p.setContent('<body><div id="probe" style="width:100px;height:30px"></div>');
 await p.evaluate(()=>{window.errors=[];window.addEventListener('error',e=>errors.push(e.message),true);window.nativeRO=ResizeObserver;});
 await p.addScriptTag({path:dir+'/vendor/vue.global.prod.js'});
 await p.addScriptTag({content:fs.readFileSync(file,'utf8').replace('qr=t.defineComponent({name:"ResizeObserver"','qr=(window.testObserver=Ur,t).defineComponent({name:"ResizeObserver"')});
 const result=await p.evaluate(async()=>{
   const node=document.getElementById('probe'),sizes=[];
   testObserver.registerHandler(node,e=>{sizes.push(e.contentRect.width);if(sizes.length===1)node.style.width='125px'});
   for(let i=0;i<10;i++)await new Promise(requestAnimationFrame);
   testObserver.unregisterHandler(node);
   return {sizes,errors:errors.slice(),nativeUnchanged:nativeRO===ResizeObserver};
 });
 assert.deepEqual(result,{sizes:[100,125],errors:[],nativeUnchanged:true});
 await p.evaluate(()=>{errors.length=0;window.$dataItems=[null,...Array.from({length:1500},(_,i)=>({id:i+1,name:'Potion'+i,itypeId:1,iconIndex:0}))];window.$gameParty={numItems:()=>1,gold:()=>0,inBattle:()=>false};});
 await p.addScriptTag({path:dir+'/rmmod.js'});
 await p.addScriptTag({path:dir+'/rmmod-ui.js'});
 await p.addStyleTag({path:dir+'/rmmod-ui.css'});

 await p.route('http://localhost/**',r=>r.fulfill({body:'',contentType:'text/css'}));
 await p.evaluate(()=>{let base=document.createElement('base');base.href='http://localhost/';document.head.appendChild(base);__RMMOD_CORE.run('menu')});
 await p.getByText('数据',{exact:true}).first().click({timeout:3000});
 const search=p.locator('.rm-search input').first();await search.waitFor({timeout:3000});
 for(let i=0;i<20;i++){
   await search.fill(['Potion1499','nothing','','Potion14'][i%4]);
   await p.setViewportSize({width:900+i%3*80,height:360+i%4*45});
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 }
 await search.fill('Potion1499');await p.waitForTimeout(200);
 assert.equal(await p.locator('.rm-count').innerText(),'1/1500');
 assert.match(await p.locator('.rm-table').innerText(),/Potion1499/);
 assert.deepEqual(await p.evaluate(()=>errors),[]);
 console.log('PASS: resize feedback and 20 table filter/resize cycles');
 await p.getByText('修改器',{exact:true}).click();
 await p.evaluate(()=>{
   window.money=735;
   Object.assign($gameParty,{gold:()=>money,gainGold:n=>money+=n});
   window.$gameMap={mapId:()=>1};
   window.$gamePlayer={SaveGameId:1};
   window.writes=[];
   window.DataManager={isThisGameFile:()=>true,saveGame:id=>{writes.push(id);return true;}};
 });
 p.setDefaultTimeout(3000);
 const amount=p.locator('.rm-gold input');
 const set=p.locator('.rm-gold').getByText('设为');
 await amount.fill('');await amount.blur();await set.click();
 const empty=await p.evaluate(()=>money);
 await amount.fill('0');await amount.blur();await set.click();
 const zero=await p.evaluate(()=>money);
 await amount.fill('920');await amount.blur();
 await set.evaluate(el=>{
   for(const [type,x] of [['pointerdown',1],['pointermove',45],['pointerup',1]])
     el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:9,clientX:x}));
 });
 const drag=await p.evaluate(()=>money);
 const save=p.getByText('存档 槽1',{exact:true});
 await save.click();
 await p.getByText(/覆盖存档槽 1/).waitFor();
 await p.evaluate(()=>{$gamePlayer.SaveGameId=2});
 await p.getByText('继续',{exact:true}).click();
 const writes=await p.evaluate(()=>window.writes);
 console.log({empty,zero,drag,writes});
 assert.deepEqual({empty,zero,drag,writes},{empty:735,zero:0,drag:0,writes:[]});

 await p.evaluate(()=>{
   let bookmarks=JSON.stringify([{mapId:1,x:2,y:3,name:'Home'}]);
   Object.defineProperty(window,'localStorage',{value:{
     getItem:k=>k==='rmmod-bookmarks'?bookmarks:null,
     setItem:(k,v)=>{if(k==='rmmod-bookmarks')bookmarks=v;}
   }});
 });
 const invalid=await p.evaluate(()=>{
   const run=window.__RMMOD_CORE.run;
   return ['save:no','save:2abc','save:4294967297','save:2:3','load:1.5','bmdel','bmgo:bad'].map(run);
 });
 assert.equal(await p.evaluate(()=>__RMMOD_CORE.getBookmarks().length),1);
 assert.ok(invalid.every(x=>x.startsWith('err:')));
 assert.deepEqual(await p.evaluate(()=>writes),[]);
 await p.getByText('存档 槽2',{exact:true}).click();
 await p.getByText('继续',{exact:true}).click();
 assert.deepEqual(await p.evaluate(()=>writes),[2]);
 await p.evaluate(()=>__RMMOD_CORE.run('menuhide'));
 await p.locator('.rm-panel').waitFor({state:'detached'});
 await p.evaluate(()=>__RMMOD_CORE.run('menushow'));
 await p.locator('.rm-panel').waitFor();
 assert.deepEqual(await p.evaluate(()=>errors),[]);

 console.log('PASS: gold, gestures, save confirmation, invalid indices, panel reopen');
 const safety=await p.evaluate(async()=>{
    const run=__RMMOD_CORE.run;
    let qty=15,clean=0,jumps=0,done;
    Object.assign($gameParty,{numItems:()=>qty,gainItem:(_,n)=>qty+=n,loseItem:(_,n)=>qty-=n});
    window.StorageManager={cleanBackup:()=>clean++};
    window.Scene_Map=function(){};
    window.SceneManager={goto:()=>jumps++};
    DataManager.saveGame=()=>new Promise(resolve=>done=resolve);
    DataManager.loadGame=()=>Promise.resolve(false);
    const pending=run('save:1'), early=clean;
    const overlap=run('load:1');
    done(false);
    const save=await pending;
    const load=await run('load:1');
    window.money=735;
    const bad=['gold:bad','itemset:1','item:1:0','itemset:1:4oops','allitems:-5'].map(run);
    return {early,clean,jumps,save,load,overlap:await overlap,bad,qty,money};
 });
 console.log(safety);
 assert.equal(safety.early+safety.clean+safety.jumps,0);
 assert.match(safety.save,/^err:/);assert.match(safety.load,/^err:/);assert.match(safety.overlap,/^warn:/);
 assert.equal(safety.qty,15);assert.equal(safety.money,735);
 assert.ok(safety.bad.every(x=>x.startsWith('err:')));
 const success=await p.evaluate(async()=>{
    let clean=0,jumps=0;
    StorageManager.cleanBackup=()=>clean++;
    SceneManager.goto=()=>jumps++;
    DataManager.saveGame=()=>Promise.reject(new Error('disk full'));
    const failed=await __RMMOD_CORE.run('save');
    DataManager.saveGame=()=>Promise.resolve(0);
    DataManager.loadGame=()=>Promise.resolve(true);
    const ok=await __RMMOD_CORE.run('save'),loaded=await __RMMOD_CORE.run('load');
    return {clean,jumps,failed,ok,loaded};
 });
 assert.match(success.failed,/^err:/);
 assert.match(success.ok,/^ok:/);assert.match(success.loaded,/^ok:/);
 assert.equal(success.clean,1);assert.equal(success.jumps,1);

 assert.deepEqual(await p.evaluate(()=>{
   const run=__RMMOD_CORE.run;
   return ['item:1','item:1:-1','itemset:1:0','gold:0'].map(cmd=>run(cmd).split(':')[0]);
 }),['ok','ok','ok','ok']);
 await p.close();
 const retry=await browser.newPage();
 let cssRequests=0;
 await retry.route('http://localhost/**',route=>{
   const name=new URL(route.request().url()).pathname;
   if(name==='/')return route.fulfill({contentType:'text/html',body:'<body></body>'});
   if(name==='/mod/rmmod-ui.css'&&++cssRequests===1)return route.abort();
   if(!['/mod/rmmod-ui.css','/mod/rmmod-ui.js','/mod/vendor/naive-ui.prod.js','/mod/vendor/vue.global.prod.js'].includes(name))return route.abort();
   return route.fulfill({path:path.join(dir,name.slice(5))});
 });
 await retry.goto('http://localhost/');
 await retry.addScriptTag({path:dir+'/rmmod.js'});
 await retry.evaluate(()=>__RMMOD_CORE.run('menu'));
 await retry.waitForFunction(()=>document.querySelector('.rm-panel')||document.querySelector('.rm-toast.err'),null,{timeout:4000});
 await retry.evaluate(()=>{__RMMOD_CORE.run('menuhide');__RMMOD_CORE.run('menushow')});
 await retry.locator('.rm-panel').waitFor({timeout:4000});
 assert.equal(cssRequests,2);
 assert.equal(await retry.locator('.rm-panel').evaluate(el=>getComputedStyle(el).position),'fixed');
 console.log('PASS: asynchronous save/load, inventory validation and CSS recovery');
 await retry.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
