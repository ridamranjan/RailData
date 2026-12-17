"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const createServer=require("../../../../src/server");
const request=require("../../../../src/api/v1/train-fare/request");
const {parse}=require("../../../../src/common/provider/IndianRailways/fare");
const {today}=require("../../../../src/refresh");

function provider(t,captcha="0") {
    const requests=[];
    t.mock.method(globalThis,"fetch",async (url,init)=>{
        const u=new URL(url);
        assert.equal(u.origin,"https://www.indianrail.gov.in");
        if (u.pathname.endsWith("/FareEnquiry.html") || u.pathname.endsWith("/TrainSchedule.html")) return new Response("",{headers:{"Set-Cookie":"test=abc; Path=/"}});
        assert.equal(init.headers.cookie,"test=abc");
        if (u.pathname.endsWith("/CaptchaConfig")) return new Response(captcha);
        if (u.pathname.endsWith("/FetchTrainData")) return Response.json(["01234 - TEST EXPRESS"]);
        if (u.pathname.endsWith("/FetchAutoComplete")) return Response.json(["HOWRAH JN - HWH","GUWAHATI - GHY"]);
        if (u.pathname.endsWith("/captchaDraw.png")) return new Response("fixture");
        assert.ok(u.pathname.endsWith("/CommonCaptcha"));
        requests.push(Object.fromEntries(u.searchParams));
        return Response.json({trainName:"TEST EXPRESS",distance:"998",baseFare:"100.50",reservationCharge:0,
            totalFare:"125",otherCharge:"N/A",privateField:"omit"});
    });
    return requests;
}

test("fare HTTP validates parameters, uses official labels and bills only successful quotes",async t=>{
    const server=createServer({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const client=globalThis.fetch;
    const get=path=>client("http://127.0.0.1:"+server.address().port+"/api/v1/train-fare/"+path);
    const calls=provider(t);
    for(const path of ["00000/HWH/GHY?class=3A","01234/123/GHY?class=3A","01234/HWH/hwh?class=SL",
        "01234/HWH/GHY","01234/HWH/GHY?class=ZZ","01234/HWH/GHY?class=SL&quota=XX",
        "01234/HWH/GHY?class=SL&class=CC","01234/HWH/GHY?class=SL&date=2099-02-30",
        "01234/HWH/GHY?class=SL&date=2000-01-01","01234/HWH/GHY?class=SL&unexpected=1"]){
        const r=await get(path);
        assert.equal(r.status,400,path);
        assert.equal(r.headers.get("x-api-usage"),"0");
    }
    assert.equal((await get("01234/HWH/MISS?class=SL")).status,404);
    assert.equal((await get("99999/HWH/GHY?class=SL")).status,404);
    const res=await get("01234/hwh/ghy?class=3a");
    assert.equal(res.status,200);
    assert.equal(res.headers.get("x-api-usage"),"1");
    assert.equal(res.headers.get("cache-control"),"no-store");
    const {data}=await res.json();
    assert.equal(data.trainNo,"01234");
    assert.equal(data.totalFare,125);
    assert.equal(data.breakdown.reservationCharge,0);
    assert.equal(data.breakdown.baseFare,100.5);
    assert.equal(data.breakdown.otherCharge,null);
    assert.equal(data.privateField,undefined);
    assert.deepEqual(calls,[{inputCaptcha:"",trainNo:"01234 - TEST EXPRESS",inputPage:"FARE",
        dt:today().split("-").reverse().join("-"),sourceStation:"HOWRAH JN - HWH",
        destinationStation:"GUWAHATI - GHY",classc:"3A",quota:"GN",language:"en"}]);
    const logs=await (await client("http://127.0.0.1:"+server.address().port+"/logs/data")).json();
    assert.equal(logs.reduce((sum,row)=>sum+row.requestCount,0),1);
});

test("fare forwards a manual challenge, chosen quota and journey date in the same session",async t=>{
    const calls=provider(t,"1");
    await request("01234","HWH","GHY",new URLSearchParams("class=sl&quota=tq&date=2099-01-02"),{
        answerChallenge:async image=>{assert.equal(image.toString(),"fixture");return "sample";}
    });
    assert.equal(calls[0].inputCaptcha,"sample");
    assert.equal(calls[0].dt,"02-01-2099");
    assert.equal(calls[0].quota,"TQ");
    assert.equal(calls[0].classc,"SL");
});

test("fare never invents prices or exposes upstream errors",()=>{
    assert.throws(()=>parse({flag:"NO"},{}),{code:"CAPTCHA_REJECTED"});
    assert.throws(()=>parse({errorMessage:"no service"},{}),{code:"FARE_UNAVAILABLE"});
    for(const totalFare of [null,undefined,"",-1,"bad"]) {
        assert.throws(()=>parse({trainName:"TEST",totalFare},{}),{code:"SERVICE_UNAVAILABLE"});
    }
});

test("fare stops before submission if the manual challenge is unanswered",async t=>{
    const calls=provider(t,"1");
    await assert.rejects(request("01234","HWH","GHY",new URLSearchParams("class=3A"),{
        answerChallenge:async()=>""}),{code:"CAPTCHA_REQUIRED"});
    assert.equal(calls.length,0);
});

test("shared enquiry keeps schedule form separate from fares",async t=>{
    const schedule=require("../../../../src/common/provider/IndianRailways/request");
    const calls=provider(t);
    // The fare fixture is deliberately rejected by the schedule parser.
    await assert.rejects(schedule("01234"),{code:"SERVICE_UNAVAILABLE"});
    assert.deepEqual(calls,[{inputCaptcha:"",trainNo:"01234 - TEST EXPRESS",inputPage:"TRAIN_SCHEDULE",language:"en"}]);
});
