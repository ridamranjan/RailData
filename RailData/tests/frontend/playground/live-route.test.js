"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {renderLiveRoute}=require("../../../frontend/playground/app");

function el(tag,text,css) {
    return {tag,text,css,children:[],append(...nodes){this.children.push(...nodes);},
        setAttribute(key,value){this[key]=value;}};
}
function preview(code) {
    const route=["A","B","C","D","E","F","G"].map(stationCode=>({
        stationCode,isHalt:["A","E","G"].includes(stationCode),
        position:stationCode==="A"?"current":stationCode<code?"passed":"upcoming"
    }));
    const box=el("div");
    renderLiveRoute(box,{route,currentStation:{stationCode:code}},el);
    const [toggle,list]=box.children;
    const rows=list.children.flatMap(n=>n.css==="liveGroup"?n.children.slice(1):[n]);
    const active=rows.filter(r=>r["aria-current"]==="location");
    assert.deepEqual(rows.map(r=>r.children[0].text),["A","B","C","D","E","F","G"]);
    assert.equal(active.length,1);
    assert.equal(active[0].children[0].text,code);
    assert.deepEqual(rows.filter(r=>r.css.includes("current")),[active[0]]);
    assert.equal(active[0].css,"liveStop current");
    return {toggle,list};
}
test("scheduled halt has the only location marker",()=>{
    const {list}=preview("E");
    assert.equal(list.children[1].tag,"details");
    assert.equal(list.children[3].tag,"details");
});
test("current pass-through stays visible with all adjacent intermediate stations",()=>{
    const {list,toggle}=preview("C");
    const group=list.children[1];
    assert.equal(group.tag,"section");
    assert.deepEqual(group.children.slice(1).map(r=>r.css),["liveStop passed passing","liveStop current","liveStop upcoming passing"]);
    toggle.onclick();
    assert.equal(list.children[3].open,true);
    toggle.onclick();
    assert.equal(list.children[3].open,false);
    assert.equal(group.children[2]["aria-current"],"location");
});
test("a later group opens when the train moves into it",()=>{
    const {list}=preview("F");
    assert.equal(list.children[1].tag,"details");
    assert.equal(list.children[3].tag,"section");
});
test("the exact route entry wins when a station code appears twice",()=>{
    const first={stationCode:"A",isHalt:true,position:"current"};
    const current={stationCode:"A",isHalt:false,position:"current"};
    const box=el("div");
    renderLiveRoute(box,{route:[first,current],currentStation:current},el);
    const [stop,group]=box.children[0].children;
    assert.equal(stop.css,"liveStop passed");
    assert.equal(group.tag,"section");
    assert.equal(group.children[1]["aria-current"],"location");
});
