"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const createServer=require("../../../../src/server");
const createCache=require("../../../../src/common/reservation-cache");

test("reservation providers keep separate fares and calendars and reject unsupported journeys",async t=>{
    const server=createServer({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const client=globalThis.fetch;
    const get=(slug,provider,route="HWH/GHY",suffix="")=>client("http://127.0.0.1:"+server.address().port+
        "/api/v1/"+slug+"/request/"+provider+"/12345/"+route+"?class=3A"+suffix);
    const calls=[];
    t.mock.method(globalThis,"fetch",async input=>{
        const url=new URL(input);
        calls.push(url);
        if (url.hostname==="cttrainsapi.confirmtkt.com")
            return Response.json({data:{"02-01-2099":{availabilityDisplayName:"WL 88",predictionPercentage:95}}});
        if (url.hostname==="www.confirmtkt.com") {
            const props={trainNumber:[0,"12345"],trainName:[0,"Express"],sourceCode:[0,"HWH"],destCode:[0,"GHY"],
                fareData:[0,{"3A":[0,{normalFare:[0,1275]}]}],
                schedules:[1,["HWH","BWN","GHY"].map(code=>[0,{destination:[0,{code:[0,code]}]}])]};
            return new Response(`<astro-island component-url="TrainSeatAvailabilityWrapper" props='${JSON.stringify(props)}'></astro-island>`);
        }
        assert.equal(url.hostname,"www.ixigo.com");
        const page={info:{code:"12345",localCommonName:"Express",origin:{code:"HWH"},destination:{code:"GHY"}},
            orgnCode:"HWH",dstnCode:"GHY",quota:"GN",fares:{"3A":{normalFare:1300}},
            availability:{"02012099":{"3A|GN":{a:"RAC 9",p:85}},"01012099":{"3A|GN":{a:"WL 8"}}}};
        return new Response(`<input id="dataBE" value='${JSON.stringify(page)}'>`);
    });
    for (const provider of ["ConfirmTKT","ixigo"]) {
        for (let i=0;i<2;i++) {
            const fare=await (await get("train-fare",provider)).json();
            assert.equal(fare.data.provider,provider);
            assert.equal(fare.data.date,null);
            assert.equal(fare.data.totalFare,provider==="ixigo"?1300:1275);
            const seats=await (await get("seat-availability",provider,"HWH/GHY","&date=2099-01-02")).json();
            const row=seats.data.availability[0];
            assert.equal(seats.data.count,1);
            assert.equal(row.date,"2099-01-02");
            assert.equal(row.predictionProvider,provider);
            assert.equal(row.predictionFor,row.availabilityText);
            assert.equal(row.predictionExactMatch,true);
            assert.equal(row.rawStatus,provider==="ixigo"?"RAC 9":"WL 88");
            assert.equal(row.predictionPercentage,provider==="ixigo"?85:95);
        }
        assert.equal((await get("train-fare",provider,"HWH/GHY","&date=2099-01-02")).status,400);
    }
    assert.equal(calls.length,5);
    assert.equal((await get("train-fare","ConfirmTKT","BWN/GHY")).status,422);
    assert.equal((await get("seat-availability","ixigo","BWN/GHY")).status,422);
    assert.equal((await get("seat-availability","ConfirmTKT","BWN/GHY","&quota=TQ")).status,200);
    assert.equal(calls.at(-1).searchParams.get("quota"),"TQ");
});

test("SQLite reuses each reservation until its exact expiry, including across restarts",t=>{
    const fs=require("node:fs");
    const dir=fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(),"rail-reservation-"));
    const file=require("node:path").join(dir,"cache.sqlite");
    let now=1000;
    let cache=createCache(file,()=>now);
    t.after(()=>{
        cache.close();
        fs.unlinkSync(file);
        fs.rmdirSync(dir);
    });
    return (async()=>{
        for (const [kind,quota,breakdown,ttl] of [
            ["fare","GN",{},86400000],["fare","TQ",{},900000],["fare","PT",{},300000],
            ["fare","GN",{tatkalFare:100},900000],["fare","TQ",{dynamicFare:20},300000],
            ["availability","GN",{},60000],["availability","TQ",{},15000],["availability","PT",{},15000]
        ]) {
            let calls=0;
            const query={trainNo:"12345",quota,class:"3A",from:"HWH",to:"GHY",date:"2099-01-01"};
            const lookup=()=>{
                calls++;
                return {success:true,data:kind==="fare"?{totalFare:500,breakdown}:{availability:[]}};
            };
            const get=()=>cache.get(kind,"indianrailways",query,lookup);
            const first=await get();
            cache.close();
            cache=createCache(file,()=>now);
            now+=ttl-1;
            assert.deepEqual(await get(),first);
            assert.equal(calls,1);
            now++;
            await get();
            assert.equal(calls,2);
            now+=86400000;
        }
    })();
});

for (const kind of ["fare","availability"]) {
    test(kind+" shares concurrent lookups, isolates cancellations and releases failed lookups",async t=>{
        const cache=createCache(":memory:");
        t.after(()=>cache.close());
        let calls=0;
        const first=new AbortController();
        const lookup=async signal=>{
            calls++;
            await new Promise(resolve=>setImmediate(resolve));
            assert.equal(signal.aborted,false);
            if (calls===1) throw new Error("busy");
            return {success:true,data:kind==="fare"?{totalFare:500}:{availability:[]}};
        };
        const get=signal=>cache.get(kind,"ixigo",{quota:"GN"},lookup,signal);
        const failed=Promise.allSettled([get(first.signal),get(),get()]);
        first.abort();
        for (const item of await failed) assert.equal(item.reason.message,"busy");
        assert.equal(calls,1);
        const results=await Promise.all(Array.from({length:100},()=>get()));
        assert.ok(results.every(result=>result.success));
        assert.deepEqual(await get(),results[0]);
        assert.equal(calls,2);
    });
}

test("direct checks and predictions share a calendar without sharing names or extending expiry",async t=>{
    const confirm=require("../../../../src/common/provider/ConfirmTKT/reservation");
    const {normalize}=require("../../../../src/api/v1/seat-availability/normalize");
    let now=0,calls=0;
    const cache=createCache(":memory:",()=>now);
    t.after(()=>cache.close());
    const query={trainNo:"12345",from:"HWH",to:"GHY",class:"3A",quota:"GN",date:"2099-01-02"};
    t.mock.method(globalThis,"fetch",async()=>{
        calls++;
        return Response.json({data:{"02-01-2099":{availabilityDisplayName:"WL 123",predictionPercentage:29}}});
    });
    const direct=()=>confirm.calendar(query,{cache},"Express");
    const predict=()=>normalize({success:true,data:{trainName:"Official",availability:[
        {date:query.date,status:"GNWL257/WL121"}
    ]}},"indianrailways",query,undefined,cache);
    const [a,b]=await Promise.all([direct(),predict()]);
    assert.equal(a.data.trainName,"Express");
    assert.equal(b.data.trainName,"Official");
    assert.equal(b.data.availability[0].predictionExactMatch,false);
    assert.equal(calls,1);
    now=59999;
    assert.equal((await predict()).data.availability[0].predictionFor,"WL 123");
    assert.equal(calls,1);
    now=60000;
    await direct();
    assert.equal(calls,2);
});
