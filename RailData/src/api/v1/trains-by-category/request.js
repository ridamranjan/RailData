"use strict";

const {ApiError}=require("../../../common/error");
const { searchLimit } = require("../../../common/validation/search");
const {directoryRows}=require("../../../common/trains/database");
const {project}=require("../../../common/trains/projection");

// Match explicit train types only. Names such as "TEJAS RAJ" can be misleading.
const categories={
    rajdhani:["RAJDHANI EXPRESS","RAJ"],
    shatabdi:["SHATABDI EXPRESS","SHT"],
    "jan-shatabdi":["JAN SHATABDI EXPRESS","JANSHATABDI","JSH"],
    "garib-rath":["GARIB RATH EXPRESS","GR"],
    superfast:["SUPER FAST","SUPERFAST EXPRESS","SUF"],
    "mail-express":["MAIL & EXPRESS","MEX"],
    special:["TRAIN ON DEMAND","SPECIAL TRAIN","SPL"],
    heritage:[],premium:["PREMIUM SPECIAL"],
    "vande-bharat":["VANDE BHARAT EXPRESS","VBEX"],
    duronto:["DURONTO EXPRESS"],
    "sampark-kranti":["SAMPARK KRANTI","SAMPARK KRANTI EXPRESS","SKRT"],
    intercity:["INTERCITY EXPRESS","INT"],
    humsafar:["HUMSAFAR EXPRESS"],
    tejas:["TEJAS EXPRESS"],
    passenger:[],suburban:[],
    memu:["MAIN LINE ELECTRICAL MULTIPLE UNIT"],
    demu:["DIESEL MULTIPLE UNIT","DIESEL MULTPLE UNIT"]
};

function request(input,{databaseFile,count}={}) {
    if (typeof input!=="string" || !/^[a-zA-Z]+(?:[-_ ]+[a-zA-Z]+)*$/.test(input)) throw new ApiError("BAD_REQUEST");
    const limit = searchLimit(count);
    const query=input.toLowerCase().replace(/[-_ ]+/g,"-");
    if (!Object.hasOwn(categories,query)) throw new ApiError("BAD_REQUEST");
    const types=[query.replaceAll("-"," ").toUpperCase(),...categories[query]];
    const trains=directoryRows(null,databaseFile,limit,false,types)
        .map(match=>project(match,undefined,true));
    return {success:true,data:{query,count:trains.length,trains}};
}

module.exports=request;
module.exports.categories=Object.keys(categories);
