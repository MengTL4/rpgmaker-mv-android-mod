// Run via suite525.py --inject .../test_canvas525.js --tasks probe.
// Use the installed WebView and real Pixi texture objects, outside timings.
window.__pa525Probe=async({result,check})=>{
    const tests=result.checks.canvasEdges=[];
    function expect(cond,name){check(cond,name);tests.push(name)}
    expect(window.PA525Canvas?.installed.length===2,'installed');
    const make=()=>new Window_ItemList(0,0,300,210);
    const list=make(), b=list.contents,ctx=b._context;
    expect(make().contents!==b,'window ownership');
    b.fillAll('red');
    ctx.save();
    ctx.translate(40,50);
    ctx.beginPath();
    ctx.rect(0,0,1,1);
    ctx.clip();
    b.paintOpacity=72;
    b.outlineWidth=22;
    b.fontItalic=true;
    list.createContents();
    expect(list.contents===b && ctx===b._context,'reuse');
    expect(ctx.getTransform().isIdentity && ctx.globalAlpha===1 && b.paintOpacity===255 &&
        !b.fontItalic && b.outlineWidth===4,'reset');
    expect(ctx.getImageData(0,0,1,1).data[3]===0,'clear');
    ctx.restore();
    ctx.fillStyle='blue';
    ctx.fillRect(2,2,2,2);
    expect(ctx.getImageData(2,2,1,1).data[2]===255 && ctx.getTransform().isIdentity,'clip and stack');
    const tex=PIXI.RenderTexture.create(list.width,list.height);
    try{Graphics._renderer.render(list,tex)}
    finally{tex.destroy({destroyBase:true})}
    expect(Object.keys(b.__baseTexture._glTextures).length>0,'GPU upload');
    b._setDirty();
    list.createContents();
    expect(list.contents!==b,'no reuse after GPU upload');
    const previous=list.contents;
    list.width+=30;
    list.createContents();
    expect(list.contents!==previous && list.contents.width===list.contentsWidth(),'resize');
    const external=list.contents=new Bitmap(list.contentsWidth(),list.contentsHeight());
    list.createContents();
    expect(list.contents!==external,'external replacement');
    const normal=new Window_Base(0,0,300,210),old=normal.contents;
    normal.createContents();
    expect(old!==normal.contents,'unrelated class');
    const help=new Window_ItemHelp(0,0,300,210,1),sprite=help._windowContentsSprite;
    expect(!sprite.renderable && !sprite.bitmap,'deferred');
    help.setCursorRect(4,4,16,16);
    expect(help._windowCursorSprite.bitmap?.width===16,'non-empty cursor');
    const before=PA525Canvas.materialized;
    help.contents=external;
    expect(sprite.renderable && help.contents===external && PA525Canvas.materialized===before,'setter while deferred');
    const other=new Window_ItemHelp(0,0,300,210,1);
    const actual=other.contents;
    expect(actual===other.contents && PA525Canvas.materialized===before+1,'single materialization');
};
