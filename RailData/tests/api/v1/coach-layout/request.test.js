"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const layout=require("../../../../src/api/v1/coach-layout/request");
const createServer=require("../../../../src/server");

test("layouts contain every number once, including short final sections",()=>{
    for (const variant of layout.variants) {
        const capacity=Number(variant.split("-")[1]);
        const {data}=layout(variant,capacity);
        assert.equal(data.variant,variant);
        assert.deepEqual(data.sections.flatMap(s=>s.seats.map(item=>item.number)),
            Array.from({length:capacity},(_,i)=>i+1));
        assert.equal(data.selectedSeat.section,data.sections.length);
    }
    assert.equal(layout("sl").data.selectedSeat,null);
    for (const [variant,number,type] of [["SL",7,"SL"],["SL-80",80,"SU"],["2A-46",46,"UB"],
        ["3A-64",2,"MB"],["CC",78,"AS"],["EC",56,"WS"]])
        assert.equal(layout(variant,number).data.selectedSeat.type,type);
});

test("coach layout validates input and counts only successful requests",async t=>{
    const server=createServer({databaseFile:":memory:"});
    t.after(()=>server.close());
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const get=value=>fetch("http://127.0.0.1:"+server.address().port+"/api/v1/coach-layout/"+value);
    const result=await get("cc-78?seat=5");
    assert.equal(result.headers.get("X-API-Usage"),"1");
    assert.equal((await result.json()).data.selectedSeat.type,"WS");
    for (const value of ["SL?seat=0","CC?seat=79","SL?seat=1&seat=2","EC?seat=1.5","2A?x=1","SL?seat="]) {
        const res=await get(value);
        assert.equal(res.status,400);
        assert.equal(res.headers.get("X-API-Usage"),"0");
    }
    for (const value of ["request/NTES/SL","request/Other/12010","request/TrainMate/12010?date=2026-12-17","request/NTES/12010?date=2026-02-30"])
        assert.equal((await get(value)).status,400);
    for (const value of ["ZZ","SL-99","database/NTES/12010"]) assert.equal((await get(value)).status,404);
});

test("TrainMate uses a matching verified rake when its coach page is missing",async t=>{
    const mate=require("../../../../src/common/provider/TrainMate/coach");
    const train={number:"22828",name:"SURAT PURI EXP",fromName:"SURAT",toName:"PURI",
        isVerifiedRake:true,rakeCoaches:["LPR","GEN","GEN","B1"]};
    t.mock.method(global,"fetch",async url=>{
        if (url==="https://trainmate.in/train-coach/22828") return new Response(null,{status:404});
        assert.equal(url,"https://api.trainmate.in/api/lookup/trains/22828");
        return Response.json({train});
    });
    const lookup=()=>mate.lookup("22828",{});
    assert.deepEqual(await lookup(),{trainName:train.name,from:"SURAT",to:"PURI",
        coachCount:4,sequence:train.rakeCoaches});
    train.isVerifiedRake=false;
    await assert.rejects(lookup(),{code:"NOT_FOUND"});
    train.isVerifiedRake=true;
    train.number="22827";
    await assert.rejects(lookup(),{code:"NOT_FOUND"});
});

test("independent sources preserve repeated coach numbers and their own output",()=>{
    const emt=require("../../../../src/common/provider/EaseMyTrip/coach");
    const mate=require("../../../../src/common/provider/TrainMate/coach");
    const html='<h1>Coach 12010</h1><div class="train-name" id="CoachId0">C1</div>';
    assert.deepEqual(emt.parse(html,"12010").coaches,[{number:"C1",position:1}]);
    assert.throws(()=>emt.parse(html,"12345"),{code:"NOT_FOUND"});
    const page='<script type="application/ld+json">{"@type":"TrainTrip","trainNumber":"12010"}</script>'+
        '<div><div>Quick Select Coach:</div><div tabindex="0">LPR</div><div tabindex="0">E1</div><div tabindex="0">LPR</div></div>';
    assert.deepEqual(mate.parse(page,"12010").sequence,["LPR","E1","LPR"]);
    assert.throws(()=>mate.parse(page,"12345"),{code:"NOT_FOUND"});
});
