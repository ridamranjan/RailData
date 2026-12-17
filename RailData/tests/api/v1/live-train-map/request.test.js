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
});
