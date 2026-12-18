"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const createServer=require("../../../../src/server");
const {normalize}=require("../../../../src/api/v1/pnr-status/request");
const synthetic="9".repeat(10);

async function fixture(t) {
    const server=createServer({databaseFile:":memory:"});
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>server.close());
    const client=global.fetch;
    const base="http://127.0.0.1:"+server.address().port;
    const route=base+"/api/v1/pnr-status";
    const mock=t.mock.method(global,"fetch",async()=>{throw new Error("Unexpected provider call");});
    const post=(payload,suffix)=>client(route+suffix,{method:"POST",
        headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    return {post,mock,get:()=>client(route+"/request/redBus"),
        logs:async()=> (await client(base+"/logs/data")).json()};
}

test("removed and unavailable PNR routes never contact a provider or record a PNR",async t=>{
    const {post,mock,logs}=await fixture(t);
    for (const suffix of ["","/challenge","/request/ixigo","/request/RapidAPI","/request/RailRadar","/request/RailMitra"]) {
        const response=await post({pnr:synthetic},suffix);
        assert.equal(response.status,404);
        assert.match(response.headers.get("cache-control"),/no-store/);
        assert.ok(!(await response.text()).includes(synthetic));
    }
    assert.equal(mock.mock.callCount(),0);
    assert.deepEqual(await logs(),[]);
});

test("only explicit missing bookings carry the negative probe result",async t=>{
    const {post,mock}=await fixture(t);
    const payload={pnr:"1234567890"};
    mock.mock.mockImplementation(async url=>{
        switch (new URL(url).hostname) {
            case "www.redbus.in":
                return Response.json({errorcode:"111",errormsg:"PNR Number doesn't exist"});
            case "tickets.paytm.com":
                return new Response('{"pnrStatusData":null,"pnrStatusError":{"error":"Flushed Pnr Or Pnr Not Yet Generated"}}');
            default:
                return Response.json({});
        }
    });
    for (const provider of ["redBus","PaytmTickets"]) {
        const response=await post(payload,"/request/"+provider);
        assert.equal(response.status,404);
        assert.equal(response.headers.get("X-PNR-Result"),"not-found");
    }
    for (const provider of ["MMT","Unknown"]) {
        const response=await post(payload,"/request/"+provider);
        assert.equal(response.status,provider==="Unknown"?404:503);
        assert.equal(response.headers.get("X-PNR-Result"),null);
    }
});

test("redBus route requires POST and validates input before provider access",async t=>{
    const {get,post,mock,logs}=await fixture(t);
    assert.equal((await get()).status,405);
    for (const input of [{pnr:"short"},{pnr:synthetic,answer:"fixture"},{pnr:"x".repeat(600)}]) {
        const response=await post(input,"/request/redBus");
        assert.ok([400,413].includes(response.status));
        assert.match(response.headers.get("cache-control"),/no-store/);
    }
    assert.equal(mock.mock.callCount(),0);
    assert.deepEqual(await logs(),[]);
});

test("mismatched booking responses and leaked identifiers are discarded",()=>{
    const raw={trainNumber:"12345",passengerList:[{currentStatus:"CNF"}]};
    for (const result of [raw,{...raw,pnrNumber:synthetic,trainName:synthetic}])
        assert.throws(()=>normalize(result,synthetic),{code:"SERVICE_UNAVAILABLE"});
});

test("Consensus charges all six attempts and combines matching results privately",async t=>{
    const {post,mock,logs}=await fixture(t);
    mock.mock.mockImplementation(async url=>{
        switch (new URL(url).hostname) {
            case "api.confirmtkt.com":
                return Response.json({Pnr:synthetic,TrainNo:"12345",Doj:"18-12-2026",
                    PassengerStatus:[{BookingStatus:"RAC/7",CurrentStatus:"CNF"}]});
            case "www.redbus.in":
                return Response.json({pnrNo:synthetic,trainNo:"12345",srcCode:"HWH",
                    passengers:[{currentStatus:"Confirm",coach:"B1",berthNo:24}]});
            default:
                return new Response(null,{status:503});
        }
    });
    const res=await post({pnr:synthetic},"/request/Consensus");
    assert.equal(res.status,200);
    assert.equal(res.headers.get("x-api-usage"),"6");
    assert.match(res.headers.get("cache-control"),/no-store/);
    assert.equal(mock.mock.callCount(),6);
    const {data}=await res.json();
    assert.equal(data.provider,"Consensus");
    assert.deepEqual(data.providers,["ConfirmTKT","redBus"]);
    assert.equal(data.journeyDate,"2026-12-18");
    assert.equal(data.from,"HWH");
    assert.equal(data.passengers[0].booking.berthNo,7);
    assert.deepEqual(data.passengers[0].current,{status:"CNF",coach:"B1",berthNo:24,berthType:null,disputed:false});
    assert.deepEqual(await logs(),[]);
});

test("Consensus handles conflicting statuses and excludes unrelated journeys",()=>{
    const combine=require("../../../../src/api/v1/pnr-status/consensus");
    const {confirmTktPnr,redBusPnr,eRailPnr}=require("../../../../src/docs").exampleData;
    const first=confirmTktPnr.data;
    const other={...redBusPnr.data,passengers:[{currentStatus:"RAC/9"}]};
    const third=eRailPnr.data;
    const result=rows=>combine(rows,first.pnr).data.passengers[0].current;
    assert.equal(result([first]).status,"CNF");
    assert.equal(result([first,other]).status,null);
    assert.equal(result([first,other,third]).status,"CNF");
    assert.equal(result([first,other,third]).disputed,true);
    assert.equal(result([first,third,{...other,trainNo:"54321"}]).disputed,false);
    assert.throws(()=>result([first,{...other,journeyDate:"2026-12-19"}]),{code:"CONFLICT"});
    assert.throws(()=>result([first,{...other,passengers:[...other.passengers,...other.passengers]}]),{code:"CONFLICT"});
});

test("PNR modes retain explicit misses across provider failures and prefer valid bookings",async t=>{
    const {post,mock}=await fixture(t);
    let available=false;
    mock.mock.mockImplementation(async url=>{
        switch (new URL(url).hostname) {
            case "railsinfo-services.makemytrip.com":
                return Response.json({TrainDetails:{Train:{}},PnrDetails:{},PassengerDetails:{}});
            case "tickets.paytm.com":
                return new Response('{"pnrStatusData":null,"pnrStatusError":{"error":"Flushed Pnr"}}');
            case "www.redbus.in":
                if (available) return Response.json({pnrNo:synthetic,trainNumber:"12345",
                    passengers:[{currentStatus:"CNF"}]});
        }
        return new Response(null,{status:503});
    });
    const lookup=name=>post({pnr:synthetic},"/request/"+name);
    assert.equal((await (await lookup("MMT")).json()).error.code,"PNR_EMPTY_RESPONSE");
    for (const mode of ["Sequential","Consensus"]) {
        const response=await lookup(mode);
        assert.equal(response.status,404);
        assert.equal(response.headers.get("x-pnr-result"),"not-found");
        assert.equal(response.headers.get("x-api-usage"),"6");
    }
    available=true;
    for (const mode of ["Sequential","Consensus"]) {
        const response=await lookup(mode);
        assert.equal(response.status,200);
        assert.equal(response.headers.get("x-pnr-result"),null);
        assert.equal((await response.json()).data.trainNo,"12345");
    }
});

test("Consensus exposes the upstream HTTP error when every provider fails",async t=>{
    const {post,mock}=await fixture(t);
    mock.mock.mockImplementation(async()=>new Response(null,{status:503}));
    const response=await post({pnr:synthetic},"/request/Consensus");
    assert.equal(response.status,502);
    assert.equal((await response.json()).error.code,"UPSTREAM_HTTP_ERROR");
    assert.equal(response.headers.get("x-api-usage"),"6");
    assert.equal(response.headers.get("x-pnr-result"),null);
});

test("Sequential falls back to Indian Railways and completes its server CAPTCHA",async t=>{
    const createPnr=require("../../../../src/api/v1/pnr-status/request");
    const req=require("node:stream").Readable.from([JSON.stringify({pnr:synthetic})]);
    req.url="/api/v1/pnr-status/request/Sequential";
    req.method="POST";
    req.headers={"content-type":"application/json"};
    let answered=0;
    const handler=createPnr({answerChallenge:image=>{
        assert.ok(Buffer.isBuffer(image));
        answered++;
        return "test-answer";
    }});
    const paths=[];
    t.mock.method(global,"fetch",async(url,options)=>{
        const request=new URL(url);
        if (request.hostname==="www.redbus.in") {
            paths.push("redBus");
            return Response.json({errorcode:"712"});
        }
        if (["api.confirmtkt.com","railsinfo-services.makemytrip.com","tickets.paytm.com"].includes(request.hostname)) {
            paths.push(request.hostname);
            return new Response("",{status:503});
        }
        if (request.hostname==="signalr2.eall.in") {
            paths.push("eRail");
            return new Response("",{status:503});
        }
        assert.equal(request.origin,"https://www.indianrail.gov.in");
        assert.equal(options.cache,"no-store");
        paths.push(request.pathname.split("/").pop());
        switch (paths.at(-1)) {
            case "PnrEnquiry.html":
                return new Response("",{headers:{"Set-Cookie":"session=fixture; Path=/"}});
            case "CaptchaConfig":
                return new Response("1");
            case "captchaDraw.png":
                return new Response(Buffer.from([1,2,3]));
            case "CommonCaptcha":
                assert.equal(options.headers.cookie,"session=fixture");
                assert.equal(request.searchParams.get("inputPnrNo"),synthetic);
                assert.equal(request.searchParams.get("inputCaptcha"),"test-answer");
                assert.equal(request.searchParams.has("trainNo"),false);
                return Response.json({pnrNumber:synthetic,trainNumber:"12345",
                    passengerList:[{passengerName:"fixture name",currentStatus:"CNF",currentCoachId:"B1"}]});
            default:
                throw new Error("Unexpected upstream step");
        }
    });
    const headers={};
    const result=await handler(req,{setHeader:(key,value)=>{headers[key]=value;}},new AbortController().signal);
    assert.equal(answered,1);
    assert.deepEqual(paths,["api.confirmtkt.com","railsinfo-services.makemytrip.com","tickets.paytm.com","eRail","PnrEnquiry.html","CaptchaConfig","captchaDraw.png","CommonCaptcha"]);
    assert.equal(headers["X-API-Usage"],"5");
    assert.equal(headers["Cache-Control"],"private, no-store");
    assert.equal(result.data.train.number,"12345");
    assert.equal(result.data.passengers[0].current.coach,"B1");
    assert.equal(result.data.pnr,synthetic);
    assert.doesNotMatch(JSON.stringify(result),/fixture name/);
});

test("Sequential reaches redBus last when Indian Railways also fails",async t=>{
    const {mock,post}=await fixture(t);
    const hosts=[];
    mock.mock.mockImplementation(async url=>{
        const host=new URL(url).hostname;
        hosts.push(host);
        if (host==="www.redbus.in") {
            return Response.json({pnrNo:synthetic,trainNo:"12345",passengers:[{currentStatus:"CNF"}]});
        }
        return new Response("",{status:503});
    });
    const response=await post({pnr:synthetic},"/request/Sequential");
    assert.equal((await response.json()).data.provider,"redBus");
    assert.equal(response.headers.get("X-API-Usage"),"6");
    assert.deepEqual(hosts.slice(-2),["www.indianrail.gov.in","www.redbus.in"]);
});

test("Sequential starts with ConfirmTKT and stops on the first booking response",async t=>{
    const hosts=[];
    t.mock.method(global,"fetch",async url=>{
        hosts.push(new URL(url).hostname);
        return Response.json({Pnr:synthetic,TrainNo:"12345",PassengerStatus:[{CurrentStatus:"CNF"}]});
    });
    const result=await pnrLookup("Sequential");
    assert.deepEqual(hosts,["api.confirmtkt.com"]);
    assert.equal(result.data.provider,"ConfirmTKT");
});

test("redBus posts the PNR and returns its booking format",async t=>{
    const hosts=[];
    t.mock.method(global,"fetch",async(url,options)=>{
        const request=new URL(url);
        hosts.push(request.hostname);
        assert.equal(request.pathname,"/rails/api/getPnrToolKitData");
        assert.equal(options.cache,"no-store");
        assert.deepEqual(JSON.parse(options.body),{mobile:"",pnr:synthetic});
        return Response.json({pnrNo:synthetic,trainNo:"20861",passengers:[
            {currentStatus:"CNF",bookingStatus:"RAC/7",passengerName:"fixture name"}
        ]});
    });
    const result=await pnrLookup("redBus");
    assert.deepEqual(hosts,["www.redbus.in"]);
    assert.equal(result.data.provider,"redBus");
    assert.equal(result.data.pnrNo,synthetic);
    assert.equal(result.data.passengers[0].currentStatus,"CNF");
    assert.doesNotMatch(JSON.stringify(result),/fixture name/);
});

test("redBus uses the boarding date and station codes without inventing seat assignments",async t=>{
    t.mock.method(global,"fetch",async()=>Response.json({
        pnrNo:synthetic,trainNumber:"12345",srcCode:"HWH",dstCode:"GHY",
        sourceDoj:"20261218",boardingStationData:{doj:"19-12-2026",stnCode:"NJP"},
        passengers:[{currentStatus:"Confirm",currentSeatDetails:"CNF",berthType:"N/A"}]
    }));
    const {data}=await pnrLookup("redBus");
    assert.equal(data.journeyDate,"2026-12-19");
    assert.equal(data.from,"HWH");
    assert.equal(data.to,"GHY");
    assert.equal(data.boardingPoint,"NJP");
    assert.deepEqual(data.passengers[0],{number:1,bookingStatus:null,currentStatus:"Confirm",
        coach:null,berthNo:null,berthCode:null});
});

test("Sequential uses successful timings and stops after the first valid fallback",async t=>{
    const {post,mock,logs}=await fixture(t);
    const hosts=[];
    let now=0;
    t.mock.method(performance,"now",()=>now);
    mock.mock.mockImplementation(async url=>{
        const host=new URL(url).hostname;
        hosts.push(host);
        if (host==="www.redbus.in") {
            now+=50;
            if (hosts.length===3) return Response.json({errorcode:"712"});
            return Response.json({pnrNo:synthetic,trainNo:"12345",passengers:[{currentStatus:"CNF"}]});
        }
        now+=200;
        return Response.json({Pnr:synthetic,TrainNo:"12345",PassengerStatus:[{CurrentStatus:"CNF"}]});
    });
    for (const provider of ["redBus","ConfirmTKT"]) {
        const response=await post({pnr:synthetic},"/request/"+provider);
        assert.equal((await response.json()).data.provider,provider);
    }
    const response=await post({pnr:synthetic},"/request/Sequential");
    assert.equal(response.headers.get("X-API-Usage"),"2");
    assert.equal((await response.json()).data.provider,"ConfirmTKT");
    assert.deepEqual(hosts.slice(2),["www.redbus.in","api.confirmtkt.com"]);
    assert.deepEqual(await logs(),[]);
});

function pnrLookup(provider, options={}) {
    const req=require("node:stream").Readable.from([JSON.stringify({pnr:synthetic})]);
    req.url="/api/v1/pnr-status/request/"+provider;
    req.method="POST";
    req.headers={"content-type":"application/json"};
    return require("../../../../src/api/v1/pnr-status/request")(options)(req,
        {setHeader(){}},new AbortController().signal);
}

test("eRail validates the relay task, returns its own response and closes the socket",async t=>{
    const fetchMock=t.mock.method(global,"fetch",async (url,options)=>{
        assert.equal(new URL(url).pathname,"/hubs/scraping/negotiate");
        assert.equal(options.cache,"no-store");
        return Response.json({connectionToken:"fixture-connection"});
    });
    const makeEvent=frame=>new MessageEvent("message",{data:JSON.stringify(frame)+"\x1e"});
    const data={pnrNumber:synthetic,trainNumber:"12345",passengerList:[
        {bookingStatus:"RAC",currentStatus:"CNF",currentStatusDetails:"CNF/B1/24/SU",passengerName:"fixture name"}
    ]};
    let closed=false;
    class FixtureSocket extends EventTarget {
        constructor(url) {
            super();
            assert.equal(new URL(url).hostname,"signalr2.eall.in");
            queueMicrotask(()=>this.dispatchEvent(new Event("open")));
        }
        send(frame) {
            const request=JSON.parse(frame.slice(0,-1));
            if (request.protocol==="json") {
                queueMicrotask(()=>this.dispatchEvent(makeEvent({})));
                return;
            }
            assert.equal(request.target,"RequestData");
            assert.deepEqual(JSON.parse(request.arguments[1]),{pnr:synthetic});
            const reply={action:"PNR",success:true,actionData:JSON.stringify({pnr:synthetic}),
                payload:JSON.stringify({data:JSON.stringify(data)})};
            queueMicrotask(()=>{
                this.dispatchEvent(makeEvent({type:3,invocationId:"0",result:{accepted:true,taskId:"fixture"}}));
                this.dispatchEvent(makeEvent({type:1,target:"ReceiveData",arguments:[{...reply,taskId:"other"}]}));
                assert.equal(closed,false);
                this.dispatchEvent(makeEvent({type:1,target:"ReceiveData",arguments:[{...reply,taskId:"fixture"}]}));
            });
        }
        close() {closed=true;}
    }
    const result=await pnrLookup("eRail",{openSocket:url=>new FixtureSocket(url)});
    assert.equal(fetchMock.mock.callCount(),1);
    assert.equal(result.data.provider,"eRail");
    assert.equal(result.data.passengerStatuses[0].current,"CNF/B1/24/SU");
    assert.doesNotMatch(JSON.stringify(result),/fixture name/);
    assert.equal(closed,true);
});

test("MMT preserves numeric fare strings and berth numbers without inferring a probability",async t=>{
    t.mock.method(global,"fetch",async()=>Response.json({
        TrainDetails:{Train:{Number:"12345"}},
        PnrDetails:{Pnr:synthetic,FareDetails:{bookingFare:"0",ticketFare:"1250.50"}},
        PassengerDetails:{PassengerStatus:[{CurrentStatus:"CNF",Berth:7,ConfirmationProbability:{}}]}
    }));
    const {data}=await pnrLookup("MMT");
    assert.deepEqual(data.fares,{bookingFare:0,ticketFare:1250.5});
    assert.equal(data.passengers[0].berth,"7");
    assert.equal(data.passengers[0].confirmationProbability,null);
});

test("new PNR providers preserve their formats and omit upstream passenger names",async t=>{
    const publicData={
        TrainDetails:{Train:{Number:"12345",Name:"Express"},ChartPrepared:false},
        PnrDetails:{Pnr:synthetic,Class:"2A",FareDetails:{bookingFare:2750}},
        PassengerDetails:{PassengerStatus:[{CurrentStatus:"CNF",BookingStatus:"RAC/7",Name:"fixture name"}]}
    };
    const confirm={
        Pnr:synthetic,TrainNo:"12345",TrainName:"Express",Class:"2A",ChartPrepared:false,
        PassengerStatus:[{CurrentStatus:"CNF",BookingStatus:"RAC/7",Name:"fixture name"}]
    };
    const hosts=[];
    t.mock.method(global,"fetch",async (url,options)=>{
        const request=new URL(url);
        hosts.push(request.hostname);
        assert.equal(options.cache,"no-store");
        assert.equal(options.redirect,"error");
        switch (request.hostname) {
            case "api.confirmtkt.com":
                assert.equal(request.pathname,"/api/pnr/status/"+synthetic);
                return Response.json(confirm);
            case "railsinfo-services.makemytrip.com":
                assert.equal(JSON.parse(options.body).pnrID,synthetic);
                return Response.json(publicData);
            case "tickets.paytm.com": {
                assert.equal(request.pathname,"/trains/pnr-enquiry/"+synthetic+"/-");
                const paytm={status:{result:"success"},body:{pnr_number:synthetic,train_number:"12345",
                    pax_info:[{currentStatus:"CNF",passengerName:"fixture name",passengerAge:"42"}]}};
                return new Response('<script>window.state='+JSON.stringify({pnrStatusData:paytm,pnrStatusError:null})+'</script>',
                    {headers:{"Content-Type":"text/html"}});
            }
            default:
                throw new Error("Unexpected provider");
        }
    });
    const [ct,mmt,paytm]=await Promise.all(["ConfirmTKT","MMT","PaytmTickets"].map(provider=>pnrLookup(provider)));
    assert.equal(ct.data.passengerStatus[0].currentStatus,"CNF");
    assert.equal(mmt.data.fares.bookingFare,2750);
    assert.equal(paytm.data.travellers[0].currentStatus,"CNF");
    assert.equal(paytm.data.pnrNumber,synthetic);
    assert.doesNotMatch(JSON.stringify(paytm),/fixture name|passengerAge/);
    assert.equal(hosts.length,3);
    for (const result of [ct,mmt]) {
        assert.equal(result.data.pnr,synthetic);
        assert.doesNotMatch(JSON.stringify(result),/fixture name/);
    }
});
