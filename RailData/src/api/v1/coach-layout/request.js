"use strict";
const {ApiError}=require("../../../common/error");

const threeTier=["LB","MB","UB","LB","MB","UB","SL","SU"];
const layouts=new Map([
    ["SL",["Sleeper",[72,80],threeTier,6]],
    ["3A",["AC three tier",[72,64],threeTier,6]],
    ["2A",["AC two tier",[54,46],["LB","UB","LB","UB","SL","SU"],4]],
    ["CC",["AC chair car",[78],["WS","MS","AS","AS","WS"],3]],
    ["EC",["Executive chair car",[56],["WS","AS","AS","WS"],2]]
]);
const names={LB:"Lower",MB:"Middle",UB:"Upper",SL:"Side lower",SU:"Side upper",
    WS:"Window",MS:"Middle seat",AS:"Aisle"};

function request(layout,seat) {
    const match=/^([a-z0-9]{2})(?:-([1-9]\d))?$/i.exec(layout);
    if (!match) throw new ApiError("BAD_REQUEST");
    const coachClass=match[1].toUpperCase();
    if (!layouts.has(coachClass)) throw new ApiError("NOT_FOUND");
    const [className,capacities,pattern,aisleAfter]=layouts.get(coachClass);
    const capacity=match[2]?Number(match[2]):capacities[0];
    if (!capacities.includes(capacity)) throw new ApiError("NOT_FOUND");
    if (seat!==undefined && (!/^[1-9]\d?$/.test(seat) || Number(seat)>capacity))
        throw new ApiError("BAD_REQUEST");
    const unit=pattern.includes("LB")?"bay":"row";
    const sections=[];
    let selectedSeat=null;
    for (let i=0;i<capacity;i++) {
        const column=i%pattern.length;
        if (!column) sections.push({number:sections.length+1,seats:[]});
        const type=pattern[column];
        const item={number:i+1,type,label:names[type]};
        sections.at(-1).seats.push(item);
        if (item.number===Number(seat)) selectedSeat={...item,section:sections.length};
    }
    return {success:true,data:{coachClass,className,variant:coachClass+"-"+capacity,
        capacity,unit,aisleAfter,selectedSeat,sections}};
}
request.variants=[...layouts].flatMap(([code,[,sizes]])=>sizes.map(size=>code+"-"+size));
module.exports=request;
