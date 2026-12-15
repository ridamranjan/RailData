"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadSchedules, compareRows } = require("../../../frontend/playground/app");
const { providers } = require("../../../src/api/v1/train-information/request");

test("comparison uses a single local snapshot and excludes Combined from provider votes", async () => {
    const calls = [];
    const data = { trainInfo: {train_no:"01234",classes:["SL"]}, route:[{stnCode:"A",platform:2}] };
    const records = await loadSchedules("01234",providers,async (path,options)=>{
        calls.push({path,options});
        return Response.json({
            data, comparison:{
                records:{NTES:data,eRail:data},
                selected:{trainInfo:{train_no:"NTES",classes:{SL:"NTES"}},route:[{platform:"eRail"}]}
            }
        });
    });
    assert.equal(calls.length,1);
    assert.equal(calls[0].path,"/playground/comparison/01234");
    assert.equal(calls[0].options.mode,"same-origin");
    assert.equal(calls[0].options.redirect,"error");
    assert.equal(records.length,6);
    assert.equal(records[5].provider,"Combined");
    assert.equal(records.filter(r=>r.status==="No record" && !r.data).length,3);
    const rows = compareRows(records,false);
    assert.equal(rows[0].source,"NTES");
    assert.equal(rows.some(r=>r.conflict || r.gap),false);
    assert.equal(compareRows(records,true).find(r=>r.label==="Platform").source,"eRail");
    await assert.rejects(loadSchedules("../12345", providers, () => assert.fail()), /Invalid train/);
});
test("comparison distinguishes conflicts, gaps and equal class sets", () => {
    const rows = compareRows([
        {data:{trainInfo:{total_distance:998,classes:["SL","3A"],type:null},route:[]}},
        {data:{trainInfo:{total_distance:1020,classes:["3A","SL"],type:"EXP"},route:[]}},
        {status:"No record"}
    ],false);
    assert.deepEqual(rows.filter(r=>r.conflict).map(r=>r.label),["Distance (km)"]);
    assert.deepEqual(rows.filter(r=>r.gap).map(r=>r.label),["Train type"]);
});

test("route comparison matches repeated visits and preserves zeros and coordinate gaps", () => {
    const rows = compareRows([
        {data:{route:[{stnCode:"A"},{stnCode:"B"},{stnCode:"A",platform:2,haltMinutes:0}]}},
        {data:{route:[{stnCode:"A"},{stnCode:"A",platform:4,haltMinutes:0,coordinates:{latitude:22}}]}}
    ],true).filter(r=>r.group === "A · visit 2");
    assert.deepEqual(rows.find(r=>r.label === "Platform").values,[2,4]);
    assert.equal(rows.find(r=>r.label === "Latitude").gap,true);
    assert.equal(rows.find(r=>r.label === "Halt (min)").gap,false);
});
