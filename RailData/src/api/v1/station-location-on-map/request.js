"use strict";

const {ApiError}=require("../../../common/error");
const lookupStation = require("../../../common/stations/lookup");
const getCoordinates=require("./database");

module.exports=function location(input,options) {
    const { stationCode, stationName } = lookupStation(input, options).stations[0];
    const coordinates=getCoordinates(stationCode,options);
    if (!coordinates) throw new ApiError("STATION_LOCATION_UNAVAILABLE");
    const mapUrl= "https://www.openstreetmap.org/?mlat="+coordinates.latitude+
        "&mlon="+coordinates.longitude+"#map=16/"+coordinates.latitude+"/"+coordinates.longitude;
    return {success:true,data:{stationCode,stationName,coordinates,mapUrl}};
};
