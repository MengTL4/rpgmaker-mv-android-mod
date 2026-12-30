// Android-only, isolated page. Color and metrics are sampled outside timings.
window.__pa525Probe=async({result,check})=>{
    const b=new Bitmap(320,80),c=b._context;
    const test=result.checks.textPaint=[];
    for(const a of ['start','end','left','right','center']){
        for(const dir of ['ltr','rtl']){
            for(const align of [undefined,null,'','left','center','right','start','end','bad']){
                c.textAlign=a;
                c.direction=dir;
                b.clear();
                b.paintOpacity=153;
                b.drawText('战利品 +14',122,10,84,38,align);
                check(c.textAlign===a && c.direction===dir && b.paintOpacity===153,'text state');
                const pixels=c.getImageData(0,0,b.width,b.height).data;
                let n=0,sum=2166136261;
                for(let i=0;i<pixels.length;i++){
                    sum=Math.imul(sum^pixels[i],16777619);
                    if((i&3)===3 && pixels[i])n++;
                }
                check(n>0,'blank text');
                test.push([a,dir,String(align),sum>>>0,n]);
            }
        }
    }
    c.textAlign='start';
    c.direction='ltr';
    result.textTrials=[];
    for(const value of [undefined,'start','start',undefined,undefined,'start']){
        const t=performance.now();
        for(let i=0;i<512;i++)b.drawText('装备',12,10,100,36,value);
        result.textTrials.push([String(value),+(performance.now()-t).toFixed(2)]);
    }
    const counts=result.alignments={};
    const proto=CanvasRenderingContext2D.prototype;
    const d=Object.getOwnPropertyDescriptor(proto,'textAlign');
    Object.defineProperty(proto,'textAlign',{...d,set(value){
        const k=String(value);
        counts[k]=(counts[k]||0)+1;
        d.set.call(this,value);
    }});
};
