// suite525.py --extra 3000 --skills --inject ... --tasks probe
// Exercise live formulas on copies and alternate the two width paths in one WebView.
window.__pa525Probe=async({go,scene,check,result,raf})=>{
    await go('Scene_Skill');
    const actor=$gameParty.battleMembers()[0],win=scene()._itemWindow;
    const list=new Window_SkillList(win.x,win.y,win.width,win.height);
    list._actor=actor;
    list._stypeId=1;
    list.makeItemList();
    list._data=list._data.slice(0,4).map(s=>({...s}));
    check(list._data.length===4,'four skills required');
    const stats=window.PA525Paint;
    const before={...stats};
    window.__pa525CostReads=0;
    try{
        for(const skill of list._data)skill.mpCostEval='cost += ++window.__pa525CostReads';
        list.drawAllItems();
        check(stats.pages===before.pages && stats.live===before.live+1 &&
            stats.paramHits===before.paramHits && stats.tpHits===before.tpHits &&
            stats.rateHits===before.rateHits && window.__pa525CostReads>=4,'live cost fallback');
        result.checks.dynamicReads=window.__pa525CostReads;
    }finally{delete window.__pa525CostReads}

    await go('Scene_Equip');
    const sw=RJO.SW,saved={...sw},enhanced=sw.textWidth;
    const items=$gameParty.battleMembers().flatMap(a=>a.equips()).filter(o=>o?.descParams?.length);
    const times=result.abWidths=[],start=PA525UI.widthHits;
    check(items.length>=12,'missing tooltips');
    function render(item,reuse){
        const panel=new Sprite_ItemHelp(360);
        const prev={...sw};
        // R20 retains only the current item's widths. The underlying
        // SpriteWindow.textWidth calls this.contents.measureTextWidth(text).
        const widths=new Map();
        function local(str){
            if(typeof str!=='string' || str.length!==1)return this.contents.measureTextWidth(str);
            const font=this.contents._makeFontNameText();
            let chars=widths.get(font);
            if(!chars)widths.set(font,chars=new Map());
            if(!chars.has(str))chars.set(str,this.contents.measureTextWidth(str));
            return chars.get(str);
        }
        try{
            sw.textWidth=reuse?enhanced:local;
            const t=performance.now();
            panel.setItem(item);
            const ms=performance.now()-t;
            const b=panel.bitmap;
            return {ms,pixels:b._context.getImageData(0,0,b.width,b.height)};
        }finally{Object.assign(sw,prev)}
    }
    try{
        for(let pass=0;pass<2;pass++)for(let i=0;i<items.length;i++){
            const newFirst=!!((i+pass)%2);
            const a=render(items[i],newFirst),b=render(items[i],!newFirst);
            check(a.pixels.width===b.pixels.width && a.pixels.height===b.pixels.height &&
                a.pixels.data.every((v,j)=>v===b.pixels.data[j]),'width pixel mismatch '+i);
            times.push(newFirst?[b.ms,a.ms]:[a.ms,b.ms]);
            await raf();
        }
        result.checks.tipPairs=times.length;
        result.widthReuses=PA525UI.widthHits-start;
        check(result.widthReuses>0,'no width cache hits');
    }finally{Object.assign(sw,saved)}
};
