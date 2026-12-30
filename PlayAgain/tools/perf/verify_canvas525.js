// Probe only. Keep all readbacks out of frame and allocation benchmarks.
window.__pa525Probe=async({result,check,raf})=>{
    const lists=result.checks.listPaint=[],decor=result.checks.decorationPaint=[];
    const stats=result.canvasStats={};
    Object.defineProperty(stats,'hooks',{enumerable:true,get:()=>window.PA525Canvas||null});
    const renderer=Graphics._renderer,off=document.createElement('canvas');
    const copy=off.getContext('2d',{willReadFrequently:true});
    function digest(bytes){
        let sum=2166136261,count=0;
        for(let i=0;i<bytes.length;i++){
            sum=Math.imul(sum^bytes[i],16777619);
            if(bytes[i] && (i&3)===3)count++;
        }
        return [sum>>>0,count];
    }
    function sample(b){
        off.width=b.width;off.height=b.height;
        copy.drawImage(b.__canvas,0,0);
        return [b.width,b.height,...digest(copy.getImageData(0,0,b.width,b.height).data)];
    }
    function render(win){
        const tex=PIXI.RenderTexture.create(win.width,win.height);
        try{
            renderer.render(win,tex);
            return digest(renderer.extract.pixels(tex));
        }finally{tex.destroy({destroyBase:true})}
    }
    for(const quality of [1,2,3,4]){
        const win=new Window_ItemHelp(0,0,240,248,quality);
        for(let i=0;i<200 && !win.windowskin.isReady();i++)await raf();
        check(win.windowskin.isReady(),'quality skin not loaded');
        win.update();
        const skin=render(win);
        check(skin[1]>100,'missing skin');
        const b=win.contents,blank=sample(b);
        check(b.width===win.contentsWidth() && b.height===win.contentsHeight() && blank[3]===0,'contents');
        b.drawText('装备 '+quality,0,0,160,42);
        const text=render(win);
        check(text[0]!==skin[0],'missing materialized text');
        decor.push([quality,skin,blank,sample(b),text]);
        const replacement=new Bitmap(46,32);
        win.contents=replacement;
        check(win.contents===replacement,'contents setter');
    }
    for(const c of [Window_SkillList,Window_ItemList,Window_ShopBuy,Window_EquipItem,Window_ShopSell]){
        const proto=c.prototype,draw=proto.drawAllItems;
        proto.drawAllItems=function(){
            const value=draw.apply(this,arguments);
            if(this.constructor===c){
                const b=this.contents,f=this._windowContentsSprite._frame;
                lists.push([c.name,this._index,this.topIndex(),this.maxItems(),...sample(b),
                    f.x,f.y,f.width,f.height,b.paintOpacity,b.fontFace,b.fontSize,b.fontBold,b.fontItalic,
                    b.textColor,b.outlineColor,b.outlineWidth]);
            }
            return value;
        };
    }
};
