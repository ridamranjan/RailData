"use strict";

const {ApiError} = require("../../../common/error");
const db = require("../../../common/trains/database");
const { providers, providerKey, project } = require("../../../common/trains/projection");

function lookup(number,{provider,databaseFile}={},stored=false) {
    const key=providerKey(provider,stored);
    if (typeof number!=="string" || !/^\d{5}$/.test(number) || number==="00000")
        throw new ApiError("INVALID_TRAIN_NUMBER");
    const [match]=db.directoryRows(number,databaseFile,1,true);
    if (!match || (key && !match.aliases.has(key))) throw new ApiError("TRAIN_NOT_FOUND");
    return {success:true,data:{query:number,count:1,trains:[project(match,key)]}};
}

module.exports=async (number,options)=>lookup(number,options);
module.exports.readStored=(number,options)=>lookup(number,options,true);
module.exports.providers=providers;
module.exports.providerKey=providerKey;
module.exports.project=project;
