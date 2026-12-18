"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const vm=require("node:vm");

test("Health removes finished provider bars and keeps the final outcome",async()=>{
    function element(tag) {
        return {tag,dataset:{},children:[],setAttribute(){},
            append(...items){this.children.push(...items)},
            replaceChildren(){this.children=[]}};
    }
    const info=element("div");
    const provider={provider:"NTES",completed:5244,total:5245,failed:2,done:5242,reused:0};
    const job={name:"schedules",state:"running",last:"2026-12-17",next:"2026-12-24",
        progress:{percent:99.99,completed:10489,total:10490,failed:2},
        providers:[provider,{...provider,provider:"ConfirmTKT",completed:5245}]};
    let poll;
    vm.runInNewContext(readFileSync(require.resolve("../../../frontend/shared/refresh.js"),"utf8"),{
        RailTime:require("../../../src/common/time"),
        document:{getElementById:id=>id==="syncInfo"?info:element("button"),createElement:element},
        window:{dispatchEvent(){}},CustomEvent:class {},
        fetch:async()=>({ok:true,json:async()=>({jobs:[job],dates:[]})}),
        clearTimeout(){},setTimeout(fn){poll=fn}
    });
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(info.children[1].children.length,1);
    assert.match(JSON.stringify(info),/99[.]9%/);
    job.progress.percent=100;
    provider.completed=5245;
    await poll();
    assert.match(JSON.stringify(info),/Finishing/);
    for (const state of ["partial","done","failed"]) {
        job.state=state;
        await poll();
        assert.equal(info.children.length,1);
        assert.equal(info.children[0].children[1].textContent,state);
        assert.doesNotMatch(JSON.stringify(info),/progress|%|ETA| complete/);
        assert.match(JSON.stringify(info),/2 failed.*Next 24 Dec/);
    }
});
