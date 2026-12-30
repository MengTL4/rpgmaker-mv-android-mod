// Inject in the disposable page with --tasks probe ... . Keep stack capture
// separate from performance timings. A pixel count is not resident memory.
window.__pa525Probe=async({result})=>{
    const counts=result.bitmaps={},uploads=result.sources={};
    const get=()=>SceneManager._scene?.constructor.name||'unknown';
    const callers=new WeakMap();
    let win='';
    const create=Window_Base.prototype.createContents;
    Window_Base.prototype.createContents=function(){
        const old=win;
        win=this.constructor.name;
        try{return create.apply(this,arguments)}
        finally{win=old}
    };
    function count(table,name,w,h){
        const pair=table[name]||(table[name]=[0,0]);
        pair[0]++;
        pair[1]+=w*h;
    }
    const bitmap=Bitmap.prototype._createCanvas;
    Bitmap.prototype._createCanvas=function(){
        const r=bitmap.apply(this,arguments),c=this.__canvas,w=c.width,h=c.height;
        let id=win;
        if(!id && w*h>10000)id=new Error().stack.split('\n').slice(2,13)
            .map(s=>s.trim().replace(/^at /,'').split(' (')[0])
            .filter(s=>!s.includes('Bitmap') && !s.startsWith('file:')).slice(0,3).join(' > ');
        const label=(id||'small')+' '+w+'x'+h;
        callers.set(c,label);
        count(counts,get()+' '+label,w,h);
        return r;
    };
    const gl=Graphics._renderer.gl;
    for(const key of ['texImage2D','texSubImage2D']){
        const fn=gl[key];
        gl[key]=function(){
            const source=arguments[arguments.length-1];
            if(source?.width && source.height){
                const tag=callers.get(source)||source.constructor.name+' '+source.width+'x'+source.height;
                count(uploads,get()+' '+tag,source.width,source.height);
            }
            return fn.apply(this,arguments);
        };
    }
};
