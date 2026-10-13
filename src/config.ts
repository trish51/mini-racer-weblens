// config.ts — release / debug switch.
//
// DEBUG = false  -> the build players get: no build number, and the leaderboard line only says
//                  "Leaderboard best: N pts" when Snapchat confirms a score (errors stay hidden).
// DEBUG = true   -> test builds: shows BUILD below the home buttons, every leaderboard step
//                  ("Sending…", errors, Snapchat's raw reply).
// Any build can also be switched into debug from the URL with ?debug (desktop testing).
export const DEBUG = false;
export const BUILD = 7;

export const debugOn = DEBUG || new URLSearchParams(location.search).has("debug");
