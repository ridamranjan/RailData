"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const server=require("../../../../src/server");

test("map validates requests before fetching and serves local map assets",async t=>{
    const app=server({databaseFile:":memory:"});
    t.after(()=>app.close());
    await new Promise(resolve=>app.listen(0,"127.0.0.1",resolve));
    const get=path=>fetch("http://127.0.0.1:"+app.address().port+path);
    for (const suffix of ["?date=invalid","?trainNo=12010","?count=10"]) {
        const res=await get("/api/v1/live-train-map"+suffix);
        assert.equal(res.status,400);
        assert.equal(res.headers.get("X-API-Usage"),"0");
    }
    assert.equal((await get("/api/v1/live-train-map/12010")).status,404);
    for (const asset of ["leaflet.js","leaflet.css","live-map.js"])
        assert.equal((await get("/playground/"+asset)).status,200);
    const regions=await get("/rail-atlas/india-regions.geojson");
    assert.equal(regions.status,200);
    assert.match(regions.headers.get("content-type"),/^application\/geo\+json/);
    const india=await regions.json();
    assert.equal(india.type,"FeatureCollection");
    assert.equal(india.features.length,36);
    assert.ok(india.features.some(feature=>feature.properties.name==="Andaman and Nicobar Islands"));
    const stations=await get("/rail-atlas/stations.json");
    assert.equal(stations.status,200);
    const directory=await stations.json();
    assert.ok(directory.some(([code,name,lat,lon])=>code==="NDLS" && name && lat>28 && lon>77));
    const atlas=await get("/rail-atlas");
    assert.doesNotMatch(atlas.headers.get("content-security-policy"),/openstreetmap|openrailwaymap/);
});

test("Atlas streams published revisions without triggering extra provider calls",{timeout:5000},async t=>{
    const sync=require("../../../../src/api/v1/live-train-map/sync");
    let now=Date.now(),calls=0;
    const stamp=new Date(now).toISOString();
    const read=sync(":memory:",()=>{
        calls++;
        return {success:true,data:{lastSweepAt:stamp,count:0,trains:[]}};
    },()=>now);
    t.mock.method(require("../../../../src/api/v1/live-train-map/request"),"create",()=>read);
    const app=server({databaseFile:":memory:"});
    const controller=new AbortController();
    t.after(()=>{
        controller.abort();
        app.closeAllConnections();
        app.close();
    });
    await new Promise(resolve=>app.listen(0,"127.0.0.1",resolve));
    const origin="http://127.0.0.1:"+app.address().port;
    const url=origin+"/rail-atlas/events";
    assert.equal((await fetch(url+"?extra=1")).status,400);
    const events=await fetch(url,{signal:controller.signal});
    assert.match(events.headers.get("content-type"),/^text\/event-stream/);
    const reader=events.body.pipeThrough(new TextDecoderStream()).getReader();
    const next=async()=>assert.equal((await reader.read()).value,"data: "+read.revision()+"\n\n");
    await next();
    assert.equal(calls,0);
    const map=await fetch(origin+"/api/v1/live-train-map");
    assert.equal(map.status,200);
    assert.equal(map.headers.get("X-Map-Revision"),String(now));
    await next();
    now+=60000;
    await read();
    await new Promise(resolve=>setImmediate(resolve));
    await next();
    assert.equal(read.revision(),String(now));
    assert.equal(calls,2);
});
