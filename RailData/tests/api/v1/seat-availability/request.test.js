"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const createServer=require("../../../../src/server");
const request=require("../../../../src/api/v1/seat-availability/request");
const {parse}=require("../../../../src/common/provider/IndianRailways/availability");
const {today}=require("../../../../src/refresh");

const days=[
    {availablityDate:"2099-12-18",availablityStatus:"GNWL12/WL5"},
    {availablityDate:"19-12-2099",availablityStatus:"RAC 9"},
    {availablityDate:"20-12-2099",availablityStatus:"AVAILABLE-0042"}
];
function provider(t,challenge=false) {
    const submitted=[];
    const mock=t.mock.method(globalThis,"fetch",async(url,init)=>{
        const u=new URL(url);
        if (u.hostname==="cttrainsapi.confirmtkt.com") return Response.json({data:{
            "18-12-2099":{availabilityDisplayName:"WL 5",prediction:"Low Chance",predictionPercentage:22},
            "19-12-2099":{availabilityDisplayName:"RAC 8",predictionPercentage:99}
        }});
        assert.equal(u.origin,"https://www.indianrail.gov.in");
        if (u.pathname==="/enquiry/SEAT/SeatAvailability.html")
            return new Response("",{headers:{"Set-Cookie":"test=seat; Path=/"}});
        assert.equal(init.headers.cookie,"test=seat");
        if (u.pathname.endsWith("/CaptchaConfig")) return new Response(challenge?"1":"0");
        if (u.pathname.endsWith("/FetchTrainData")) return Response.json(["01234 - TEST EXPRESS"]);
        if (u.pathname.endsWith("/FetchAutoComplete")) return Response.json(["HOWRAH JN - HWH","GUWAHATI - GHY"]);
        if (u.pathname.endsWith("/captchaDraw.png")) return new Response("fixture");
        assert.equal(u.pathname,"/enquiry/CommonCaptcha");
        submitted.push(Object.fromEntries(u.searchParams));
        if (u.searchParams.get("classc")==="CC") return Response.json({errorMessage:"class unavailable"});
        return Response.json({trainNumber:"01234 - TEST EXPRESS",trainName:null,avlDayList:days,extra:"omit"});
    });
    return {mock,submitted};
}

test("HTTP seat enquiry validates before fetching, caches successes and bills successful responses only",async t=>{
    const server=createServer({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const client=globalThis.fetch;
    const base="http://127.0.0.1:"+server.address().port;
    const get=path=>client(base+"/api/v1/seat-availability/"+path);
    const {mock,submitted}=provider(t);
    for (const path of ["00000/HWH/GHY?class=SL","01234/HWH/HWH?class=SL","01234/HWH/GHY",
        "01234/HWH/GHY?class=SL&quota=XX","01234/HWH/GHY?class=ZZ","01234/HWH/GHY?class=SL&date=2099-02-30",
        "01234/HWH/GHY?class=SL&date=2000-01-01","01234/HWH/GHY?class=SL&class=3A"]) {
        const response=await get(path);
        assert.equal(response.status,400,path);
        assert.equal(response.headers.get("x-api-usage"),"0");
    }
    assert.equal(mock.mock.callCount(),0);
    assert.equal((await get("99999/HWH/GHY?class=SL")).status,404);
    assert.equal((await get("01234/ABC/GHY?class=SL")).status,404);
    const unavailable=await get("01234/HWH/GHY?class=CC");
    assert.equal(unavailable.status,422);
    assert.equal(unavailable.headers.get("x-api-usage"),"0");
    for (let i=0;i<2;i++) {
        const response=await get("01234/hwh/ghy?class=3a&date=2099-12-18");
        assert.equal(response.status,200);
        assert.equal(response.headers.get("x-api-usage"),"1");
        assert.equal(response.headers.get("cache-control"),"no-store");
        const {data}=await response.json();
        assert.equal(data.trainNo,"01234");
        assert.equal(data.trainName,"TEST EXPRESS");
        assert.equal(data.count,3);
        assert.equal(data.extra,undefined);
        assert.deepEqual(data.availability,[
            {date:"2099-12-18",status:"WAITLIST",availabilityText:"WL 5",rawStatus:"GNWL12/WL5",prediction:"Low Chance",predictionPercentage:22,predictionProvider:"ConfirmTKT",predictionFor:"WL 5",predictionExactMatch:true,canBook:true},
            {date:"2099-12-19",status:"RAC",availabilityText:"RAC 9",rawStatus:"RAC 9",prediction:"99% Chance",predictionPercentage:99,predictionProvider:"ConfirmTKT",predictionFor:"RAC 8",predictionExactMatch:false,canBook:true},
            {date:"2099-12-20",status:"AVAILABLE",availabilityText:"Available 42",rawStatus:"AVAILABLE-0042",prediction:null,predictionPercentage:null,canBook:true}
        ]);
    }
    assert.equal(submitted.length,2);
    assert.deepEqual(submitted[1],{inputCaptcha:"",trainNo:"01234 - TEST EXPRESS",inputPage:"SEAT",
        dt:"18-12-2099",sourceStation:"HOWRAH JN - HWH",destinationStation:"GUWAHATI - GHY",
        classc:"3A",quota:"GN",language:"en"});
    const logs=await (await client(base+"/logs/data")).json();
    assert.equal(logs.reduce((sum,r)=>sum+r.requestCount,0),2);
    assert.ok(logs.some(r=>r.path==="/api/v1/seat-availability/01234/HWH/GHY"));
});

test("manual seat challenge uses the requested quota and today's IST date",async t=>{
    const {submitted}=provider(t,true);
    const params=new URLSearchParams("class=sl&quota=tq");
    await assert.rejects(request("01234","HWH","GHY",params,{answerChallenge:async()=>""}),{code:"CAPTCHA_REQUIRED"});
    assert.equal(submitted.length,0);
    const result=await request("01234","HWH","GHY",params,{answerChallenge:async image=>{
        assert.equal(image.toString(),"fixture");
        return "sample";
    }});
    assert.equal(result.data.date,today());
    assert.equal(submitted[0].inputCaptcha,"sample");
    assert.equal(submitted[0].quota,"TQ");
});

test("Indian Railways ISO calendar preserves unavailable and waitlisted days",()=>{
    const raw={trainName:"SARAIGHAT EXP",avlDayList:[
        {availablityDate:"2026-12-18",availablityStatus:"NOT AVAILABLE"},
        {availablityDate:"2026-12-19",availablityStatus:"GNWL164/WL88"}
    ]};
    assert.deepEqual(parse(raw,{trainNo:"12345"}).data.availability,[
        {date:"2026-12-18",status:"NOT AVAILABLE"},
        {date:"2026-12-19",status:"GNWL164/WL88"}
    ]);
    raw.avlDayList[0].availablityDate="2026-02-29";
    assert.throws(()=>parse(raw,{}),{code:"INVALID_SEAT_CALENDAR"});
});

test("empty boards, bad dates, wrong trains and rejected challenges stay distinct",()=>{
    const raw={trainName:"TEST",avlDayList:[]};
    assert.equal(parse(raw,{}).data.count,0);
    assert.throws(()=>parse({flag:"NO"},{}),{code:"CAPTCHA_REJECTED"});
    assert.throws(()=>parse({...raw,trainNumber:"01234"},{trainNo:"12345"}),{code:"SEAT_TRAIN_MISMATCH"});
    assert.equal(parse({...raw,trainNumber:1234,avlDayList:[{availabilityDate:" 1-2-2099 ",availabilityStatus:" RAC 1 "}]},
        {trainNo:"01234"}).data.availability[0].date,"2099-02-01");
    for (const avlDayList of [null,{},[{}],[{...days[0],availablityDate:"31-02-2099"}],
        [{...days[0],availablityStatus:" "}]])
        assert.throws(()=>parse({...raw,avlDayList},{}),{code:"INVALID_SEAT_CALENDAR"});
});

test("prediction failures preserve the Indian Railways calendar and closed booking status",async t=>{
    const {normalize}=require("../../../../src/api/v1/seat-availability/normalize");
    const confirm=require("../../../../src/common/provider/ConfirmTKT/reservation");
    t.mock.method(confirm,"calendar",async()=>{throw new Error("offline");});
    const query={trainNo:"12345",quota:"GN"};
    const result=await normalize(parse({trainName:"SARAIGHAT EXP",avlDayList:[
        {availablityDate:"2026-12-18",availablityStatus:"NOT AVAILABLE"},
        {availablityDate:"2026-12-19",availablityStatus:"GNWL164/WL88"}
    ]},query),"indianrailways",query);
    assert.deepEqual(result.data.availability,[
        {date:"2026-12-18",status:"NOT_AVAILABLE",availabilityText:"Not Available",rawStatus:"NOT AVAILABLE",prediction:"No More Booking",predictionPercentage:0,canBook:false},
        {date:"2026-12-19",status:"WAITLIST",availabilityText:"WL 88",rawStatus:"GNWL164/WL88",prediction:null,predictionPercentage:null,canBook:true}
    ]);
});

test("closed statuses stay distinct and cannot be booked",()=>{
    const {entry}=require("../../../../src/api/v1/seat-availability/normalize");
    for (const [status,expected] of [["REGRET/GNWL143","REGRET"],["NOT AVAILABLE","NOT_AVAILABLE"],
        ["TRAIN CANCELLED","CANCELLED"],["CHART PREPARED","BOOKING_CLOSED"]]) {
        const row=entry({date:"2026-12-24",status});
        assert.equal(row.status,expected);
        assert.equal(row.canBook,false);
        assert.equal(row.rawStatus,status);
        assert.equal(row.predictionProvider,undefined);
    }
});

test("a different WL position is disclosed but another booking category is excluded",async t=>{
    const {normalize}=require("../../../../src/api/v1/seat-availability/normalize");
    const confirm=require("../../../../src/common/provider/ConfirmTKT/reservation");
    t.mock.method(confirm,"calendar",async()=>({data:{availability:[
        {date:"2026-12-26",status:"WL 123",prediction:"Low Chance",predictionPercentage:29},
        {date:"2026-12-27",status:"RAC 7",predictionPercentage:95}
    ]}}));
    const result=await normalize({data:{availability:[
        {date:"2026-12-26",status:"GNWL257/WL121"},
        {date:"2026-12-27",status:"GNWL199/WL141"}
    ]}},"indianrailways",{quota:"GN"});
    assert.deepEqual(result.data.availability[0],{date:"2026-12-26",status:"WAITLIST",availabilityText:"WL 121",
        rawStatus:"GNWL257/WL121",prediction:"Low Chance",predictionPercentage:29,predictionProvider:"ConfirmTKT",
        predictionFor:"WL 123",predictionExactMatch:false,canBook:true});
    assert.equal(result.data.availability[1].predictionPercentage,null);
    assert.equal(result.data.availability[1].predictionFor,undefined);
});
