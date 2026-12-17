"use strict";
const {load}=require("cheerio");
const fetchData=require("../../fetch");
const {ApiError}=require("../../error");

function parse(html,trainNo) {
    const $=load(html);
    const title=$("h1").text().trim();
    if (!title.split(/\s+/).includes(trainNo)) throw new ApiError("NOT_FOUND");
    const coaches=[];
    for (const node of $(".train-name[id^=CoachId]")) {
        const number=$(node).text().trim();
        const image=$(node).attr("onclick")?.match(/\/([\w-]+)\.(?:png|svg|jpg)/i);
        if (!number) continue;
        coaches.push({position:coaches.length+1,number,...(image?{seatMap:image[1]}:{})});
    }
    if (!coaches.length) throw new ApiError("NOT_FOUND");
    return {title,coachCount:coaches.length,coaches};
}
async function lookup(trainNo,{signal}) {
    return parse(await fetchData("https://www.easemytrip.com/railways/train-coach/"+trainNo+"/",
        {responseType:"text",signal}),trainNo);
}
module.exports={parse,lookup};
