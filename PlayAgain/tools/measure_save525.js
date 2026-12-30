// Diagnose a saveLength difference in an isolated --tasks probe ... saveCheck
// run. Never store the save or field values. This pass is not for timing.
window.__pa525Probe=async({result})=>{
    const original=JsonEx.stringify;
    JsonEx.stringify=function(x){
        const str=original.apply(this,arguments);
        if(x?.system && x?.party && x?.actors){
            const out=result.sizes={}, data=JSON.parse(str);
            const sizes=o=>Object.fromEntries(Object.keys(o).map(k=>[k,JSON.stringify(o[k]).length]));
            out.totals=sizes(data);
            for(const name of ['map','screen','system','timer','player','party','variables','actors']){
                if(data[name])out[name]=sizes(data[name]);
            }
            if(data.map?._events){
                const events=data.map._events['@a']||data.map._events;
                out.events=sizes(events);
                if(Array.isArray(events))out.eventFields=events.map(e=>e && sizes(e));
            }
        }
        return str;
    };
};
