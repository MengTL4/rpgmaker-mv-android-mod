// Disposable suite page only. Do not send any serialized game data to the host.
window.__pa525Probe=async({result,run,check})=>{
    const log=result.codec=[],now=()=>performance.now();
    const separate=window.__separateGear525||0;
    if(separate){
        const arr=DataManager._independentArmors;
        check(arr.length>=separate,'not enough test gear');
        for(let i=arr.length-separate;i<arr.length;i++){
            const row=arr[i];
            check(row && $dataArmors[row.id]===row,'test identity');
            arr[i]=$dataArmors[row.id]=structuredClone(row);
        }
    }
    for(let i=0;i<4;i++){
        const data=DataManager.makeSaveContents();
        let text,copy;
        function timed(op,fn){
            const native=JSON[op],t=now();
            let sub=0,value;
            if(window.__splitJson525)JSON[op]=function(){
                const start=now();
                const v=native.apply(this,arguments);
                sub+=now()-start;
                return v;
            };
            try{value=fn()}finally{JSON[op]=native}
            const total=now()-t;
            log.push({op,total,native:window.__splitJson525?sub:null,length:op==='stringify'?value.length:text.length});
            return value;
        }
        await run('Save.write.'+i,()=>{text=timed('stringify',()=>JsonEx.stringify(data))},5);
        await run('Save.read.'+i,()=>{copy=timed('parse',()=>JsonEx.parse(text))},5);
        check(copy.party instanceof Game_Party && copy.armors.length===data.armors.length,'bad save');
        if(!i){
            const rows=data.armors.filter(Boolean),set=new Set();
            for(const row of rows)for(const val of Object.values(row))if(val && typeof val==='object')set.add(val);
            result.layout={count:rows.length,distinctObjects:set.size,
                keys:Object.keys(rows[0]||{}).length,shapes:new Set(rows.map(r=>Object.keys(r).join('|'))).size};
        }
        text=copy=null;
    }
    result.codecStats={...PA525Save};
};
